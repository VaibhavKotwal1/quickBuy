'use strict';
/* Quick Buy single-page front end. Talks to the FastAPI backend under /api. */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '₹' + Number(n).toLocaleString('en-IN');
const when = t => new Date(t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const S = { user: null, cart: load('qb_cart', []), cats: null, next: '', cur: null };
const token = () => localStorage.getItem('qb_token');
const view = html => { $('#app').innerHTML = html; };
const FLOW = ['pending', 'confirmed', 'packed', 'shipped', 'delivered'];
const LABEL = { pending: 'Order placed', confirmed: 'Confirmed', packed: 'Packed', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' };

/* ---------- helpers ---------- */
async function api(path, { method = 'GET', body, form } = {}) {
    const h = {}; let b;
    if (token()) h.Authorization = 'Bearer ' + token();
    if (form) b = form; else if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    const r = await fetch('/api' + path, { method, headers: h, body: b });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
        if (r.status === 401 && token()) logout(true);
        throw new Error(Array.isArray(d.detail) ? d.detail.map(x => x.msg).join(', ') : d.detail || 'Something went wrong');
    }
    return d;
}
let tt;
function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(tt); tt = setTimeout(() => t.className = 'toast', 2600);
}
const saveCart = () => { localStorage.setItem('qb_cart', JSON.stringify(S.cart)); renderNav(); };
const unit = i => (i.wholesale_price && i.qty >= i.min_qty) ? i.wholesale_price : i.price;
const cartTotal = () => S.cart.reduce((a, i) => a + unit(i) * i.qty, 0);
const img = (src, alt, cls = 'thumb') => src ? `<img class="${cls}" src="${esc(src)}" alt="${esc(alt)}" loading="lazy">` : `<div class="${cls}"></div>`;
const tag = s => `<span class="tag ${s === 'delivered' ? 'ok' : s === 'cancelled' ? 'bad' : ''}">${LABEL[s] || s}</span>`;
const empty = (h, p, a = '') => `<div class="empty"><h3>${h}</h3><p class="muted">${p}</p>${a}</div>`;
async function categories() { return S.cats || (S.cats = await api('/categories')); }
function guard(role) {
    if (!S.user) { S.next = location.hash; location.hash = '#/login'; return true; }
    if (role && S.user.role !== role) { view(empty('This page is for sellers', 'Create a seller account to list products.')); return true; }
    return false;
}
function logout(silent) {
    localStorage.removeItem('qb_token'); S.user = null; renderNav();
    if (!silent) { toast('You are logged out'); location.hash = '#/'; }
}
function renderNav() {
    const n = S.cart.reduce((a, i) => a + i.qty, 0);
    $('#nav').innerHTML = (S.user
        ? `${S.user.role === 'vendor' ? '<a href="#/dashboard">My shop</a>' : ''}<a href="#/orders">Orders</a><button class="linkbtn" data-action="logout">Log out</button>`
        : '<a href="#/login">Log in</a><a href="#/register">Sign up</a>') +
        `<a class="cart-link" href="#/cart">Cart<span>${n}</span></a>`;
}
const card = p => `<article class="pcard"><a href="#/product/${p.id}">${img(p.images[0], p.title)}</a>
  <div class="body"><h3><a href="#/product/${p.id}">${esc(p.title)}</a></h3>
  <a class="shop muted" href="#/shop/${esc(p.shop.slug)}">${esc(p.shop.name)}, ${esc(p.shop.city)}</a>
  <div class="foot"><span class="price">${money(p.price)}</span>
  ${p.stock === 0 ? '<span class="tag bad">Sold out</span>' : p.wholesale_price ? `<span class="tag">Bulk ${money(p.wholesale_price)}</span>` : ''}</div></div></article>`;
const grid = ps => `<div class="grid">${ps.map(card).join('')}</div>`;

/* ---------- views ---------- */
async function home(params) {
    const q = params.get('q') || '', cat = params.get('category') || '', sort = params.get('sort') || 'new';
    const [cats, ps] = await Promise.all([categories(), api(`/products?q=${encodeURIComponent(q)}&category=${cat || 0}&sort=${sort}`)]);
    const link = o => '#/?' + new URLSearchParams(Object.entries({ q, category: cat, sort, ...o }).filter(([, v]) => v && v !== 'new')).toString();
    view(`${!q && !cat ? `<section class="hero"><h1>Buy direct from local suppliers.</h1>
      <p>Browse catalogs from small manufacturers and wholesalers near you. See the price, order in a minute, and pay when it arrives.</p>
      <a class="btn gold" href="#/register?role=vendor">Start selling</a></section>` : ''}
    <nav class="chips" aria-label="Categories"><a class="chip ${!cat ? 'active' : ''}" href="${link({ category: '' })}">All</a>
      ${cats.map(c => `<a class="chip ${cat == c.id ? 'active' : ''}" href="${link({ category: c.id })}">${esc(c.name)}</a>`).join('')}</nav>
    <div class="section-head"><h2>${q ? `Results for “${esc(q)}”` : 'New arrivals'}</h2>
      <label class="small">Sort <select data-sort data-base="${esc(link({ sort: '' }))}">
        <option value="new">Newest</option><option value="price_asc" ${sort === 'price_asc' ? 'selected' : ''}>Price: low to high</option>
        <option value="price_desc" ${sort === 'price_desc' ? 'selected' : ''}>Price: high to low</option></select></label></div>
    ${ps.length ? grid(ps) : empty('No products found', 'Try a different word or pick another category.')}`);
}

async function shop(params, slug) {
    const d = await api('/shops/' + slug), s = d.shop;
    view(`<section class="shop-head"><div><h1 style="font-size:2rem">${esc(s.name)}</h1>
      <p class="muted" style="margin:0">${esc(s.city)} · ${d.products.length} products</p></div>
    <div class="actions">${s.whatsapp ? `<a class="btn wa" href="https://wa.me/${esc(s.whatsapp)}">Chat on WhatsApp</a>` : ''}
      <a class="btn ghost" href="https://wa.me/?text=${encodeURIComponent(location.href)}">Share catalog</a>
      <button class="btn ghost" type="button" data-copy>Copy link</button></div></section>
    ${d.products.length ? grid(d.products) : empty('No products yet', "This shop hasn't listed anything. Check back soon.")}`);
}

async function product(params, id) {
    const p = S.cur = await api('/products/' + id);
    view(`<div class="detail"><div class="gallery">${img(p.images[0], p.title, 'main')}
    ${p.images.length > 1 ? `<div class="thumbs">${p.images.map((u, i) => `<img src="${esc(u)}" alt="Photo ${i + 1}" class="${i ? '' : 'on'}">`).join('')}</div>` : ''}</div>
    <div><p class="muted small" style="margin:0">${esc(p.category || '')}</p>
    <h1 style="font-size:2rem">${esc(p.title)}</h1>
    <p>Sold by <a href="#/shop/${esc(p.shop.slug)}">${esc(p.shop.name)}</a>, ${esc(p.shop.city)}</p>
    <div class="panel"><div class="big-price" id="unit-price">${money(p.price)}</div>
      <p class="small muted" style="margin:.2rem 0 1rem">Per piece. Pay on delivery.</p>
      ${p.wholesale_price ? `<table class="tiers"><tr><th>Quantity</th><th>Price each</th></tr>
        <tr><td>1 to ${p.min_wholesale_qty - 1}</td><td>${money(p.price)}</td></tr>
        <tr><td>${p.min_wholesale_qty} or more</td><td>${money(p.wholesale_price)}</td></tr></table>` : ''}
      ${p.stock > 0 ? `<div class="field"><label for="qty">Quantity</label>
        <div class="qty"><button type="button" data-step="-1" aria-label="Decrease">−</button>
        <input id="qty" type="number" value="1" min="1" max="${p.stock}">
        <button type="button" data-step="1" aria-label="Increase">+</button></div>
        <span class="small muted"> ${p.stock} in stock</span></div>
        <button class="btn gold block" data-action="add">Add to cart</button>`
            : '<p><span class="tag bad">Sold out</span> Ask the supplier when it is back.</p>'}</div>
    ${p.description ? `<h3 style="margin-top:1.5rem">About this product</h3><p style="white-space:pre-line">${esc(p.description)}</p>` : ''}</div></div>`);
}

function cart() {
    if (!S.cart.length) return view(empty('Your cart is empty', 'Find something you like and add it here.', '<a class="btn" href="#/">Browse products</a>'));
    const groups = {};
    S.cart.forEach(i => (groups[i.shop_id] ||= { name: i.shop_name, items: [] }).items.push(i));
    const gs = Object.values(groups), gt = g => g.items.reduce((a, i) => a + unit(i) * i.qty, 0);
    view(`<h1 style="font-size:2rem">Your cart</h1><div class="two-col"><div>
    ${gs.map(g => `<section class="group"><h3>${esc(g.name)}</h3>${g.items.map(i => `<div class="line-item">
      ${img(i.image, '', '')} <div><a href="#/product/${i.id}"><strong>${esc(i.title)}</strong></a><br>
      <span class="muted small">${money(unit(i))} each${i.wholesale_price && i.qty >= i.min_qty ? ' · bulk price' : ''}</span>
      <div style="margin-top:.4rem;display:flex;gap:.5rem;align-items:center"><div class="qty">
        <button type="button" data-step="-1" aria-label="Decrease">−</button>
        <input type="number" value="${i.qty}" min="1" max="${i.stock}" data-cart="${i.id}" aria-label="Quantity">
        <button type="button" data-step="1" aria-label="Increase">+</button></div>
        <button class="btn ghost" style="padding:.3rem .7rem" data-action="remove" data-id="${i.id}">Remove</button></div></div>
      <div class="price">${money(unit(i) * i.qty)}</div></div>`).join('')}</section>`).join('')}
    <p class="small muted">Items from different shops ship separately. You will get one order per shop.</p></div>
    <aside class="panel"><h3>Order summary</h3>
      ${gs.map(g => `<div class="sum-row"><span>${esc(g.name)}</span><span>${money(gt(g))}</span></div>`).join('')}
      <div class="sum-row total"><span>Total</span><span>${money(cartTotal())}</span></div>
      <p class="small muted">Delivery charges, if any, are agreed with the supplier.</p>
      <a class="btn gold block" href="#/checkout">Go to checkout</a></aside></div>`);
}

function checkout() {
    if (guard()) return;
    if (!S.cart.length) { location.hash = '#/cart'; return; }
    view(`<h1 style="font-size:2rem">Checkout</h1><form class="two-col" data-form="checkout">
    <div class="panel"><h3>Delivery details</h3>
      <div class="field"><label for="name">Full name</label><input id="name" name="name" value="${esc(S.user.name)}" required></div>
      <div class="field"><label for="phone">Mobile number</label><input id="phone" name="phone" type="tel" inputmode="numeric" pattern="[0-9]{10}" value="${esc(S.user.phone)}" required>
        <span class="small muted">The delivery person will call this number.</span></div>
      <div class="field"><label for="address">Full address</label><textarea id="address" name="address" rows="3" required></textarea></div>
      <div class="field"><label for="pincode">Pincode</label><input id="pincode" name="pincode" inputmode="numeric" pattern="[0-9]{6}" required></div>
      <h3 style="margin-top:1.5rem">Payment</h3>
      <label class="pay-opt"><input type="radio" name="pay" checked><span><strong>Cash on Delivery</strong><br><span class="small muted">Pay in cash when your order arrives.</span></span></label>
      <label class="pay-opt disabled"><input type="radio" name="pay" disabled><span><strong>UPI / Card</strong><br><span class="small muted">Coming soon.</span></span></label></div>
    <aside class="panel"><h3>Your order</h3>
      ${S.cart.map(i => `<div class="sum-row small"><span>${i.qty} × ${esc(i.title)}</span><span>${money(unit(i) * i.qty)}</span></div>`).join('')}
      <div class="sum-row total"><span>Pay on delivery</span><span>${money(cartTotal())}</span></div>
      <button class="btn gold block" type="submit">Place order</button></aside></form>`);
}

async function orders() {
    if (guard()) return;
    const os = await api('/orders');
    view(`<h1 style="font-size:2rem">My orders</h1>` + (os.length ? `<div class="table-scroll"><table class="data">
    <tr><th>Order</th><th>Shop</th><th>Date</th><th>Total</th><th>Status</th><th></th></tr>
    ${os.map(o => `<tr><td>#${o.id}</td><td>${esc(o.shop.name)}</td><td>${when(o.created_at)}</td><td>${money(o.total)}</td><td>${tag(o.status)}</td><td><a href="#/order/${o.id}">Track</a></td></tr>`).join('')}
    </table></div>` : empty('No orders yet', 'Your orders will show up here.', '<a class="btn" href="#/">Start shopping</a>')));
}

async function order(params, id) {
    if (guard()) return;
    const o = await api('/orders/' + id), at = {};
    o.logs.forEach(l => at[l.status] = l.time);
    const idx = FLOW.indexOf(o.status);
    const steps = o.status === 'cancelled'
        ? [{ l: LABEL.pending, s: 'done', t: at.pending }, { l: 'Cancelled', s: 'now', t: at.cancelled }]
        : FLOW.map((k, i) => ({ l: LABEL[k], s: k === 'delivered' && idx === 4 ? 'done' : i < idx ? 'done' : i === idx ? 'now' : 'todo', t: at[k] }));
    view(`<div class="section-head"><h1 style="font-size:2rem">Order #${o.id}</h1>${tag(o.status)}</div><div class="two-col">
    <section class="panel"><h3>Tracking</h3><ol class="track">${steps.map(s => `<li class="${s.s}"><strong>${s.l}</strong>${s.t ? `<span class="small muted">${when(s.t)}</span>` : ''}</li>`).join('')}</ol>
      ${o.status === 'pending' && S.user.role !== 'vendor' ? `<button class="btn ghost" data-action="cancel" data-id="${o.id}">Cancel order</button>` : ''}</section>
    <aside><div class="panel" style="margin-bottom:1rem"><h3>Items from ${esc(o.shop.name)}</h3>
      ${o.items.map(i => `<div class="sum-row"><span>${i.quantity} × ${esc(i.title)}</span><span>${money(i.quantity * i.unit_price)}</span></div>`).join('')}
      <div class="sum-row total"><span>Pay on delivery</span><span>${money(o.total)}</span></div></div>
      <div class="panel"><h3>Delivering to</h3><p style="margin:0;white-space:pre-line">${esc(o.name)}\n${esc(o.address)}\n${esc(o.phone)}</p>
      ${o.shop.whatsapp ? `<a class="btn wa block" style="margin-top:1rem" href="https://wa.me/${esc(o.shop.whatsapp)}?text=${encodeURIComponent('Order #' + o.id)}">Message the supplier</a>` : ''}</div></aside></div>`);
}

async function dashboard() {
    if (guard('vendor')) return;
    const d = await api('/vendor/dashboard'), st = d.stats;
    view(`<div class="section-head"><div><h1 style="font-size:2rem">${esc(d.shop.name)}</h1>
      ${d.shop.is_approved ? '' : '<span class="tag">Waiting for admin approval</span>'}</div>
    <div class="shop-head" style="margin:0;padding:.6rem"><a class="btn gold" href="#/sell/new">Add product</a>
      <button class="btn ghost" type="button" data-copy="${location.origin}/#/shop/${esc(d.shop.slug)}">Copy catalog link</button></div></div>
    <div class="stats"><div class="stat"><span class="muted">New orders</span><b>${st.pending}</b></div>
      <div class="stat"><span class="muted">To ship</span><b>${st.to_ship}</b></div>
      <div class="stat"><span class="muted">Delivered revenue</span><b>${money(st.revenue)}</b></div>
      <div class="stat"><span class="muted">Low stock</span><b>${st.low_stock}</b></div></div>
    <h2>Recent orders</h2><div class="table-scroll"><table class="data"><tr><th>Order</th><th>Customer</th><th>Total</th><th>Payment</th><th>Update status</th></tr>
    ${d.orders.map(o => `<tr><td><a href="#/order/${o.id}">#${o.id}</a></td><td>${esc(o.name)}</td><td>${money(o.total)}</td><td>Cash on Delivery</td>
      <td><select data-status="${o.id}" aria-label="Status for order ${o.id}">${[...FLOW, 'cancelled'].map(k => `<option value="${k}" ${o.status === k ? 'selected' : ''}>${LABEL[k]}</option>`).join('')}</select></td></tr>`).join('')
        || '<tr><td colspan="5" class="muted">No orders yet. Share your catalog link to get started.</td></tr>'}</table></div>
    <h2 style="margin-top:2rem">Your products</h2><div class="table-scroll"><table class="data"><tr><th>Product</th><th>Price</th><th>Stock</th><th></th></tr>
    ${d.products.map(p => `<tr><td>${esc(p.title)}${p.is_active ? '' : ' <span class="tag">Hidden</span>'}</td><td>${money(p.price)}</td>
      <td>${p.stock}${p.stock < 5 ? ' <span class="tag bad">Low</span>' : ''}</td><td><a href="#/sell/edit/${p.id}">Edit</a></td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">You have not added any products.</td></tr>'}</table></div>`);
}

async function productForm(params, id) {
    if (guard('vendor')) return;
    const cats = await categories();
    const p = id ? (await api('/vendor/dashboard')).products.find(x => x.id == id) : null;
    if (id && !p) throw new Error('Product not found');
    const v = k => esc(p ? (p[k] ?? '') : '');
    view(`<div class="auth" style="max-width:640px"><h1 style="font-size:2rem">${p ? 'Edit product' : 'Add product'}</h1>
    <form class="panel" data-form="product" data-id="${id || ''}">
      <div class="field"><label for="title">Product name</label><input id="title" name="title" value="${v('title')}" required maxlength="150"></div>
      <div class="field"><label for="category_id">Category</label><select id="category_id" name="category_id">${cats.map(c => `<option value="${c.id}" ${p && p.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="description">Description</label><textarea id="description" name="description" rows="3">${v('description')}</textarea></div>
      <div class="row2"><div class="field"><label for="price">Price (₹)</label><input id="price" name="price" type="number" min="1" step="0.01" value="${v('price')}" required></div>
        <div class="field"><label for="stock">Stock</label><input id="stock" name="stock" type="number" min="0" value="${p ? p.stock : 1}" required></div></div>
      <div class="row2"><div class="field"><label for="wholesale_price">Bulk price (₹, optional)</label><input id="wholesale_price" name="wholesale_price" type="number" min="1" step="0.01" value="${v('wholesale_price')}"></div>
        <div class="field"><label for="min_wholesale_qty">Bulk price from quantity</label><input id="min_wholesale_qty" name="min_wholesale_qty" type="number" min="2" value="${p ? p.min_wholesale_qty : 10}"></div></div>
      <div class="field"><label for="images">Photos${p ? ' (add more)' : ''}</label><input id="images" name="images" type="file" accept="image/*" multiple></div>
      ${p ? `<div class="field checkline"><input id="is_active" name="is_active" type="checkbox" ${p.is_active ? 'checked' : ''}><label for="is_active" style="margin:0">Show in catalog</label></div>` : ''}
      <button class="btn gold block" type="submit">Save product</button></form></div>`);
}

function login() {
    view(`<div class="auth"><h1 style="font-size:2rem">Log in</h1><form class="panel" data-form="login">
    <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email"></div>
    <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="current-password"></div>
    <button class="btn block" type="submit">Log in</button></form>
    <p class="muted">New here? <a href="#/register">Create an account</a></p></div>`);
}

function register(params) {
    const vendor = params.get('role') === 'vendor';
    view(`<div class="auth"><h1 style="font-size:2rem">Create your account</h1><form class="panel" data-form="register">
    <div class="field"><label>I want to</label>
      <label class="pay-opt"><input type="radio" name="role" value="buyer" ${vendor ? '' : 'checked'}><span>Buy products</span></label>
      <label class="pay-opt"><input type="radio" name="role" value="vendor" ${vendor ? 'checked' : ''}><span>Sell products</span></label></div>
    <div class="field"><label for="name">Your name</label><input id="name" name="name" required></div>
    <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required></div>
    <div class="field"><label for="phone">Mobile number</label><input id="phone" name="phone" type="tel" pattern="[0-9]{10}" required></div>
    <div class="field"><label for="password">Password (6 or more characters)</label><input id="password" name="password" type="password" minlength="6" required autocomplete="new-password"></div>
    <div id="shop-fields" class="${vendor ? '' : 'hide'}"><div class="field"><label for="shop_name">Shop name</label><input id="shop_name" name="shop_name"></div>
      <div class="row2"><div class="field"><label for="city">City</label><input id="city" name="city"></div>
      <div class="field"><label for="whatsapp">WhatsApp number</label><input id="whatsapp" name="whatsapp" placeholder="919876543210"></div></div></div>
    <button class="btn gold block" type="submit">Create account</button></form></div>`);
}

/* ---------- router ---------- */
const routes = [[/^\/?$/, home], [/^\/shop\/([\w-]+)$/, shop], [/^\/product\/(\d+)$/, product], [/^\/cart$/, cart], [/^\/checkout$/, checkout],
[/^\/orders$/, orders], [/^\/order\/(\d+)$/, order], [/^\/dashboard$/, dashboard], [/^\/sell\/new$/, productForm], [/^\/sell\/edit\/(\d+)$/, productForm],
[/^\/login$/, login], [/^\/register$/, register]];
async function route() {
    const [path, qs] = (location.hash.slice(1) || '/').split('?'), params = new URLSearchParams(qs || '');
    for (const [re, fn] of routes) {
        const m = path.match(re);
        if (!m) continue;
        try { await fn(params, ...m.slice(1)); }
        catch (e) { view(empty("Couldn't load this page", esc(e.message), '<a class="btn" href="#/">Go home</a>')); }
        return window.scrollTo(0, 0);
    }
    view(empty('Page not found', 'That link does not lead anywhere.', '<a class="btn" href="#/">Go home</a>'));
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
    const step = e.target.closest('.qty button');
    if (step) {
        const i = step.parentElement.querySelector('input'), max = +i.max || 999;
        i.value = Math.min(max, Math.max(1, (+i.value || 1) + +step.dataset.step));
        return i.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const th = e.target.closest('.thumbs img');
    if (th) { $('.gallery .main').src = th.src; document.querySelectorAll('.thumbs img').forEach(x => x.classList.remove('on')); return th.classList.add('on'); }
    const b = e.target.closest('[data-action],[data-copy]');
    if (!b) return;
    if (b.hasAttribute('data-copy')) {
        try { await navigator.clipboard.writeText(b.dataset.copy || location.href); toast('Link copied'); } catch { toast('Could not copy the link', true); }
        return;
    }
    const a = b.dataset.action, p = S.cur;
    try {
        if (a === 'logout') logout();
        if (a === 'add') {
            const q = Math.max(1, Math.min(p.stock, +$('#qty').value || 1)), ex = S.cart.find(i => i.id === p.id);
            if (ex) ex.qty = Math.min(p.stock, ex.qty + q);
            else S.cart.push({ id: p.id, qty: q, title: p.title, price: p.price, wholesale_price: p.wholesale_price, min_qty: p.min_wholesale_qty, stock: p.stock, shop_id: p.shop.id, shop_name: p.shop.name, image: p.images[0] || '' });
            saveCart(); toast('Added to cart');
        }
        if (a === 'remove') { S.cart = S.cart.filter(i => i.id != b.dataset.id); saveCart(); cart(); }
        if (a === 'cancel' && confirm('Cancel this order?')) { await api(`/orders/${b.dataset.id}/cancel`, { method: 'POST' }); toast('Order cancelled'); route(); }
    } catch (err) { toast(err.message, true); }
});

document.addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset.cart) { const i = S.cart.find(x => x.id == t.dataset.cart); i.qty = Math.max(1, Math.min(i.stock, +t.value || 1)); saveCart(); cart(); }
    if (t.dataset.sort !== undefined) location.hash = t.dataset.base + (t.dataset.base.includes('?') ? '&' : '?') + 'sort=' + t.value;
    if (t.dataset.status) {
        try { await api(`/orders/${t.dataset.status}/status`, { method: 'PATCH', body: { status: t.value } }); toast('Status updated'); dashboard(); }
        catch (err) { toast(err.message, true); route(); }
    }
    if (t.name === 'role' && $('#shop-fields')) $('#shop-fields').classList.toggle('hide', t.value !== 'vendor');
});

document.addEventListener('input', e => {
    if (e.target.id === 'qty' && S.cur && $('#unit-price')) {
        const p = S.cur, w = p.wholesale_price && +e.target.value >= p.min_wholesale_qty;
        $('#unit-price').textContent = money(w ? p.wholesale_price : p.price);
    }
});

document.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, kind = f.dataset.form, btn = f.querySelector('[type=submit]');
    if (f.id === 'search') { location.hash = '#/?q=' + encodeURIComponent($('#q').value.trim()); return; }
    if (!kind) return;
    const fd = new FormData(f), v = Object.fromEntries(fd);
    btn.disabled = true;
    try {
        if (kind === 'login' || kind === 'register') {
            if (kind === 'register') v.role = fd.get('role');
            const r = await api('/' + kind, { method: 'POST', body: v });
            localStorage.setItem('qb_token', r.token); S.user = r.user; renderNav();
            toast('Welcome, ' + r.user.name.split(' ')[0]);
            const n = S.next || (r.user.role === 'vendor' ? '#/dashboard' : '#/'); S.next = ''; location.hash = n;
        }
        if (kind === 'checkout') {
            const body = { name: v.name, phone: v.phone, address: v.address, pincode: v.pincode, items: S.cart.map(i => ({ product_id: i.id, quantity: i.qty })) };
            await api('/orders', { method: 'POST', body });
            S.cart = []; saveCart(); toast('Order placed. Pay when it arrives.'); location.hash = '#/orders';
        }
        if (kind === 'product') {
            const id = f.dataset.id, out = new FormData();
            ['title', 'description', 'price', 'stock', 'category_id', 'min_wholesale_qty'].forEach(k => out.append(k, v[k] ?? ''));
            if (v.wholesale_price) out.append('wholesale_price', v.wholesale_price);
            if (id) out.append('is_active', f.querySelector('#is_active').checked);
            fd.getAll('images').filter(x => x.size).forEach(x => out.append('images', x));
            await api(id ? '/products/' + id : '/products', { method: id ? 'PUT' : 'POST', form: out });
            toast('Product saved'); location.hash = '#/dashboard';
        }
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; }
});

addEventListener('hashchange', route);
(async function boot() {
    if (token()) { try { S.user = await api('/me'); } catch { localStorage.removeItem('qb_token'); } }
    renderNav(); route();
})();
