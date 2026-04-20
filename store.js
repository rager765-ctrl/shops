/**
 * Kwabz Store Online — Global State Manager
 * Migrated to Firebase Compatibility (v8) SDK for local file:// support.
 */

const KwabzStore = (() => {
  // ─── Storage Keys ──────────────────────────────────────────
  const KEYS = {
    CART: 'kwabz_cart',
    ADMIN_AUTH: 'kwabz_admin_auth',
    LOCAL_DATA_MIGRATED: 'kwabz_data_migrated_to_firestore',
  };

  // ─── Local Cache ───────────────────────────────────────────
  let localProducts = [];
  let localCategories = [];
  let localOrders = [];
  let isFirestoreInitialized = false;

  // ─── Event System ──────────────────────────────────────────
  const listeners = {};

  function on(event, callback) {
    if (!listeners[event]) listeners[event] = [];
    listeners[event].push(callback);
  }

  function emit(event, data) {
    if (listeners[event]) {
      listeners[event].forEach(cb => cb(data));
    }
  }

  // ─── ID Generator ──────────────────────────────────────────
  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
  }

  // ─── Firestore Initialization (Compat Mode) ─────────────────
  async function init() {
    if (isFirestoreInitialized) return;

    // Check if firebase compat SDK is available
    if (typeof firebase === 'undefined' || !firebase.firestore) {
      console.warn('[KwabzStore] Firebase SDK not found. Retrying...');
      setTimeout(init, 500);
      return;
    }

    try {
      const db = firebase.firestore();
      console.log('[KwabzStore] Initializing Cloud Sync...');

      // 1. Sync Products
      db.collection('products').onSnapshot((snapshot) => {
        localProducts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        localProducts.sort((a,b) => _convertToDate(b.created_at) - _convertToDate(a.created_at));
        console.log(`[KwabzStore] ${localProducts.length} products synced.`);
        emit('products_changed', localProducts);
      }, (err) => console.error('[KwabzStore] Products Error:', err));

      // 2. Sync Categories
      db.collection('categories').onSnapshot((snapshot) => {
        localCategories = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        console.log(`[KwabzStore] ${localCategories.length} categories synced.`);
        emit('categories_changed', localCategories);
      }, (err) => console.error('[KwabzStore] Categories Error:', err));

      // 3. Sync Orders
      db.collection('orders').onSnapshot((snapshot) => {
        localOrders = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        localOrders.sort((a,b) => _convertToDate(b.created_at) - _convertToDate(a.created_at));
        console.log(`[KwabzStore] ${localOrders.length} orders synced.`);
        emit('orders_changed', localOrders);
      }, (err) => console.error('[KwabzStore] Orders Error:', err));

      isFirestoreInitialized = true;
      console.log('[KwabzStore] FIREBASE LIVE');

      await _migrateLocalStorageToFirestore();
    } catch (err) {
      console.error('[KwabzStore] Sync Initialization Failed:', err);
    }
  }

  // Helper to handle both string dates and Firestore Timestamps
  function _convertToDate(val) {
    if (!val) return new Date(0);
    if (val.toDate && typeof val.toDate === 'function') return val.toDate();
    if (val.seconds) return new Date(val.seconds * 1000);
    return new Date(val);
  }

  async function _migrateLocalStorageToFirestore() {
    if (localStorage.getItem(KEYS.LOCAL_DATA_MIGRATED)) return;
    const db = firebase.firestore();

    const oldProducts = JSON.parse(localStorage.getItem('kwabz_products') || '[]');
    const oldCategories = JSON.parse(localStorage.getItem('kwabz_categories') || '[]');

    if (oldProducts.length > 0 || oldCategories.length > 0) {
      console.log('[KwabzStore] Migrating legacy data...');
      for (const cat of oldCategories) {
        await db.collection('categories').doc(cat.id).set(cat);
      }
      for (const prod of oldProducts) {
        await db.collection('products').doc(prod.id).set(prod);
      }
      localStorage.setItem(KEYS.LOCAL_DATA_MIGRATED, 'true');
      console.log('[KwabzStore] Migration done.');
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  PUBLIC METHODS
  // ═══════════════════════════════════════════════════════════════

  function getProducts() { return localProducts; }
  function getCategories() { return localCategories; }
  function getOrders() { return localOrders; }
  
  function getProductById(id) { return localProducts.find(p => p.id === id) || null; }
  function getCategoryById(id) { return localCategories.find(c => c.id === id) || null; }
  
  function getProductsByCategory(categoryId) {
    if (!categoryId || categoryId === 'all') return localProducts;
    return localProducts.filter(p => p.category_id === categoryId);
  }

  async function addProduct(data) {
    const db = firebase.firestore();
    const newDoc = {
      ...data,
      created_at: new Date().toISOString(),
      timestamp: firebase.firestore.FieldValue.serverTimestamp()
    };
    const docRef = await db.collection('products').add(newDoc);
    return { id: docRef.id, ...newDoc };
  }

  async function updateProduct(id, updates) {
    await firebase.firestore().collection('products').doc(id).update(updates);
    return { id, ...updates };
  }

  async function deleteProduct(id) {
    await firebase.firestore().collection('products').doc(id).delete();
    return true;
  }

  async function toggleProductStock(id) {
    const p = getProductById(id);
    if (!p) return null;
    return await updateProduct(id, { in_stock: !p.in_stock });
  }

  async function addCategory(data) {
    const newDoc = { ...data, created_at: new Date().toISOString() };
    const docRef = await firebase.firestore().collection('categories').add(newDoc);
    return { id: docRef.id, ...newDoc };
  }

  async function deleteCategory(id) {
    await firebase.firestore().collection('categories').doc(id).delete();
    return true;
  }

  // ─── Cart ─────────────────
  function _getCart() { return JSON.parse(localStorage.getItem(KEYS.CART) || '[]'); }
  function _setCart(cart) { localStorage.setItem(KEYS.CART, JSON.stringify(cart)); }
  function getCart() { return _getCart(); }
  function clearCart() { _setCart([]); emit('cart_changed', []); }
  function getCartTotal() { return _getCart().reduce((s, i) => s + (i.price * i.quantity), 0); }
  function getCartItemCount() { return _getCart().reduce((s, i) => s + i.quantity, 0); }

  function addToCart(product, quantity = 1) {
    const cart = _getCart();
    const existing = cart.find(i => i.product_id === product.id);
    if (existing) {
      existing.quantity += quantity;
    } else {
      cart.push({
        product_id: product.id,
        name: product.name,
        price: product.discount > 0 ? (product.price * (1 - product.discount/100)) : product.price,
        quantity,
        image_url: product.image_url
      });
    }
    _setCart(cart);
    emit('cart_changed', cart);
    return cart;
  }

  function removeFromCart(id) {
    const cart = _getCart().filter(i => i.product_id !== id);
    _setCart(cart);
    emit('cart_changed', cart);
    return cart;
  }

  function updateCartQuantity(id, qty) {
    const cart = _getCart();
    const item = cart.find(i => i.product_id === id);
    if (!item) return cart;
    if (qty <= 0) return removeFromCart(id);
    item.quantity = qty;
    _setCart(cart);
    emit('cart_changed', cart);
    return cart;
  }

  // ─── Orders ────────────────
  async function createOrder(customerInfo) {
    const cart = _getCart();
    if (cart.length === 0) return null;
    const order = {
      order_number: '#' + (1000 + localOrders.length + 1),
      customer: customerInfo,
      items: cart,
      total_price: getCartTotal(),
      status: 'pending',
      created_at: new Date().toISOString()
    };
    const docRef = await firebase.firestore().collection('orders').add(order);
    clearCart();
    return { id: docRef.id, ...order };
  }

  async function updateOrderStatus(id, status) {
    await firebase.firestore().collection('orders').doc(id).update({ status });
    return true;
  }

  // ─── Auth (Local) ──────────
  function adminLogin(email, pw) {
    if (email === 'admin@kwabzstore.com' && pw === 'kwabz2026') {
      localStorage.setItem(KEYS.ADMIN_AUTH, JSON.stringify({ loggedIn: true, email }));
      return true;
    }
    return false;
  }
  function adminLogout() { localStorage.removeItem(KEYS.ADMIN_AUTH); }
  function isAdminLoggedIn() {
    const auth = JSON.parse(localStorage.getItem(KEYS.ADMIN_AUTH) || 'null');
    return auth && auth.loggedIn === true;
  }

  // ─── WhatsApp ──────────────
  function sendOrderViaWhatsApp(order, phone = '233553866329') {
    let msg = `🛍️ *NEW ORDER — KWABZ STORE*\n\nOrder: ${order.order_number}\nCustomer: ${order.customer.name}\nTotal: GH₵${order.total_price.toFixed(2)}\n\nStatus: Pending Confirmation`;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank');
  }

  return {
    init, on, emit, getProducts, getCategories, getOrders, getProductById, getCategoryById,
    getProductsByCategory, addProduct, updateProduct, deleteProduct, toggleProductStock,
    addCategory, deleteCategory, getCart, addToCart, removeFromCart, updateCartQuantity,
    clearCart, getCartTotal, getCartItemCount, createOrder, updateOrderStatus,
    adminLogin, adminLogout, isAdminLoggedIn, sendOrderViaWhatsApp, generateId
  };
})();
