'use client';

import React, { createContext, useContext, useEffect, useReducer, useRef, ReactNode } from 'react';
import { Product, CartItem, lineKey } from '@/types/product';
import { track, gaItem } from '@/lib/analytics';

interface CartState {
  items: CartItem[];
  total: number;
}

type CartAction =
  | { type: 'ADD_ITEM'; payload: { product: Product; quantity: number } }
  | { type: 'REMOVE_ITEM'; payload: string }
  | { type: 'UPDATE_QUANTITY'; payload: { productId: string; quantity: number } }
  | { type: 'CLEAR_CART' }
  | { type: 'LOAD'; payload: CartItem[] }
  | { type: 'SET_IMAGES'; payload: Record<string, string> };

interface CartContextType {
  state: CartState;
  addItem: (product: Product, quantity: number) => void;
  /** Takes the line key (lineKey(product)). */
  removeItem: (lineId: string) => void;
  updateQuantity: (lineId: string, quantity: number) => void;
  clearCart: () => void;
  getItemCount: () => number;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

const CART_KEY = 'ma-cart-v1';

const cartReducer = (state: CartState, action: CartAction): CartState => {
  const priceOf = (p: Product) => (p.newPrice && p.newPrice > 0 ? p.newPrice : p.price);
  switch (action.type) {
    case 'ADD_ITEM': {
      const existingItemIndex = state.items.findIndex(
        item => lineKey(item.product) === lineKey(action.payload.product)
      );

      if (existingItemIndex >= 0) {
        const updatedItems = state.items.map((item, i) =>
          i === existingItemIndex ? { ...item, quantity: item.quantity + action.payload.quantity } : item
        );
        const total = updatedItems.reduce((sum, item) => sum + priceOf(item.product) * item.quantity, 0);
        return { items: updatedItems, total };
      } else {
        const newItems = [...state.items, { product: action.payload.product, quantity: action.payload.quantity }];
        const total = newItems.reduce((sum, item) => sum + priceOf(item.product) * item.quantity, 0);
        return { items: newItems, total };
      }
    }

    case 'REMOVE_ITEM': {
      const filteredItems = state.items.filter(item => lineKey(item.product) !== action.payload);
      const total = filteredItems.reduce((sum, item) => sum + priceOf(item.product) * item.quantity, 0);
      return { items: filteredItems, total };
    }

    case 'UPDATE_QUANTITY': {
      if (action.payload.quantity <= 0) {
        return cartReducer(state, { type: 'REMOVE_ITEM', payload: action.payload.productId });
      }

      const updatedItems = state.items.map(item =>
        lineKey(item.product) === action.payload.productId
          ? { ...item, quantity: action.payload.quantity }
          : item
      );
      const total = updatedItems.reduce((sum, item) => sum + priceOf(item.product) * item.quantity, 0);
      return { items: updatedItems, total };
    }

    case 'CLEAR_CART':
      return { items: [], total: 0 };

    case 'LOAD': {
      const items = action.payload;
      return { items, total: items.reduce((sum, item) => sum + priceOf(item.product) * item.quantity, 0) };
    }

    case 'SET_IMAGES': {
      // payload: product id + option sku -> fresh photo URL
      const items = state.items.map((i) => {
        const url = action.payload[`${i.product._id}::${i.product.variantSku || ''}`];
        return url ? { ...i, product: { ...i.product, imageUrl: url } } : i;
      });
      return { ...state, items };
    }

    default:
      return state;
  }
};

export const CartProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(cartReducer, { items: [], total: 0 });
  const loaded = useRef(false);

  // Keep the cart across page loads and visits (this browser only).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CART_KEY);
      const items = raw ? (JSON.parse(raw) as CartItem[]) : [];
      if (Array.isArray(items) && items.length) {
        dispatch({
          type: 'LOAD',
          payload: items.filter((i) => i?.product?._id && i.quantity > 0).slice(0, 50),
        });
      }
    } catch {
      // storage blocked or corrupt: start with an empty cart
    }
    loaded.current = true;
  }, []);

  // Carts saved before photos moved off Cloudinary (Dec 2026) point at images
  // that no longer load: fetch the current photo for those items once.
  const refreshed = useRef(false);
  useEffect(() => {
    if (refreshed.current || !state.items.length) return;
    refreshed.current = true;
    const stale = state.items.filter((i) => /res\.cloudinary\.com/.test(i.product.imageUrl || ''));
    if (!stale.length) return;
    Promise.all(
      stale.map(async (i) => {
        try {
          const res = await fetch(`/api/products/${i.product._id}`);
          if (!res.ok) return null;
          const d = await res.json();
          const v = Array.isArray(d.variants) ? d.variants.find((x: { sku?: string }) => x.sku === i.product.variantSku) : undefined;
          const url: string | undefined = v?.images?.[0] || d.imageUrl;
          return url ? ([`${i.product._id}::${i.product.variantSku || ''}`, url] as [string, string]) : null;
        } catch {
          return null;
        }
      })
    ).then((pairs) => {
      const map = Object.fromEntries(pairs.filter(Boolean) as [string, string][]);
      if (Object.keys(map).length) dispatch({ type: 'SET_IMAGES', payload: map });
    });
  }, [state.items]);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      const slim = state.items.map(({ product: p, quantity }) => ({
        quantity,
        product: {
          _id: p._id,
          name: p.name,
          description: '',
          category: p.category,
          imageUrl: p.imageUrl,
          price: p.price,
          newPrice: p.newPrice,
          oldPrice: p.oldPrice,
          deviceCompatibility: p.deviceCompatibility,
          variantSku: p.variantSku,
          variantLabel: p.variantLabel,
          model: p.model,
        },
      }));
      localStorage.setItem(CART_KEY, JSON.stringify(slim));
    } catch {
      // ignore
    }
  }, [state.items]);

  const addItem = (product: Product, quantity: number) => {
    dispatch({ type: 'ADD_ITEM', payload: { product, quantity } });
    const item = gaItem(product, quantity);
    track('add_to_cart', { value: (item.price || 0) * quantity, items: [item] });
  };

  // GA4 remove_from_cart / add_to_cart for quantity changes in the cart.
  const lineOf = (lineId: string) => state.items.find((i) => lineKey(i.product) === lineId);
  const removeItem = (productId: string) => {
    const line = lineOf(productId);
    dispatch({ type: 'REMOVE_ITEM', payload: productId });
    if (line) {
      const item = gaItem(line.product, line.quantity);
      track('remove_from_cart', { value: (item.price || 0) * line.quantity, items: [item] });
    }
  };

  const updateQuantity = (productId: string, quantity: number) => {
    const line = lineOf(productId);
    dispatch({ type: 'UPDATE_QUANTITY', payload: { productId, quantity } });
    if (line && quantity !== line.quantity) {
      const delta = Math.abs(quantity - line.quantity);
      const item = gaItem(line.product, delta);
      track(quantity > line.quantity ? 'add_to_cart' : 'remove_from_cart', { value: (item.price || 0) * delta, items: [item] });
    }
  };

  const clearCart = () => {
    dispatch({ type: 'CLEAR_CART' });
  };

  const getItemCount = () => {
    return state.items.reduce((count, item) => count + item.quantity, 0);
  };

  return (
    <CartContext.Provider value={{
      state,
      addItem,
      removeItem,
      updateQuantity,
      clearCart,
      getItemCount
    }}>
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};
