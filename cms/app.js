/* Trang quản trị Thiên Nga Store.
 * Một trang tĩnh, không cần build: API phục vụ thư mục này tại /cms và mọi dữ liệu đi qua
 * /api/admin/* với header x-admin-key. Dữ liệu luôn được đưa vào DOM bằng textContent
 * (không dùng innerHTML) để nội dung do người dùng nhập không chạy được như mã.
 */
(() => {
  'use strict';

  const KEY_STORE = 'tn-admin-key';
  const MAX_EDGE = 2000; // cạnh dài tối đa của ảnh sau khi thu nhỏ trước lúc upload
  const SHRINK_OVER_BYTES = 1.5 * 1024 * 1024;

  const PAYMENT_STATUS = { pending: 'Chờ thanh toán', paid: 'Đã thanh toán', cod: 'Thanh toán khi nhận', cancelled: 'Đã huỷ' };
  const ORDER_STATUS = { pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', shipping: 'Đang giao', delivered: 'Đã giao', cancelled: 'Đã huỷ' };

  const state = {
    key: sessionStorage.getItem(KEY_STORE) || localStorage.getItem(KEY_STORE) || '',
    tab: 'products',
    products: null,
    categories: null,
    sizeCharts: [],
    orders: null,
    vouchers: null,
    chartsLoaded: false,
    editing: null, // { kind: 'product' | 'category' | 'voucher' | 'chart', data, isNew }
    productFilter: { q: '', missingOnly: false },
    missing: new Set(), // id sản phẩm có ảnh chính không tải được
    openOrder: null,
  };

  // ── Tiện ích DOM ────────────────────────────────────────────────────────────
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'style') el.style.cssText = v; // qua CSSOM, để CSP không cần 'unsafe-inline'
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'multiple') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const $app = document.getElementById('app');
  const vnd = (n) => (Number(n) || 0).toLocaleString('vi-VN') + ' ₫';
  const fmtDate = (d) => (d ? new Date(d).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '');

  function toast(msg, isError) {
    const el = h('div', { class: 'toast' + (isError ? ' err' : '') }, msg);
    document.getElementById('toasts').append(el);
    setTimeout(() => el.remove(), isError ? 6000 : 2600);
  }

  function slugify(s) {
    return String(s || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  // ── API ─────────────────────────────────────────────────────────────────────
  async function api(path, { method = 'GET', body, form } = {}) {
    const headers = { 'x-admin-key': state.key };
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch('/api' + path, { method, headers, body: payload });
    } catch {
      throw new Error('Không kết nối được máy chủ');
    }
    if (res.status === 401) {
      logout('Khoá quản trị không đúng hoặc đã bị đổi.');
      throw new Error('Phiên đăng nhập không còn hợp lệ');
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* không phải JSON */ }
    if (!res.ok) {
      const m = data && data.message;
      throw new Error((Array.isArray(m) ? m.join('; ') : m) || `Lỗi ${res.status}`);
    }
    return data;
  }

  /** Thu nhỏ ảnh lớn ngay trên trình duyệt để upload nhanh và không tốn đĩa máy chủ. */
  async function shrinkImage(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { return file; }
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= MAX_EDGE && file.size <= SHRINK_OVER_BYTES) { bitmap.close(); return file; }
    const scale = Math.min(1, MAX_EDGE / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // ảnh PNG nền trong suốt → nền trắng khi chuyển sang JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  }

  async function uploadImage(file, folder) {
    const form = new FormData();
    form.append('file', await shrinkImage(file));
    form.append('folder', folder);
    const res = await api('/admin/uploads', { method: 'POST', form });
    return res.url;
  }

  // ── Đăng nhập ───────────────────────────────────────────────────────────────
  function logout(message) {
    state.key = '';
    sessionStorage.removeItem(KEY_STORE);
    localStorage.removeItem(KEY_STORE);
    state.products = state.categories = state.orders = state.vouchers = null;
    state.chartsLoaded = false;
    state.editing = null;
    renderLogin(message);
  }

  function renderLogin(message) {
    const err = h('div', { class: 'error' }, message || '');
    const keyInput = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true, placeholder: 'Khoá quản trị' });
    const remember = h('input', { type: 'checkbox' });
    const submit = h('button', { class: 'btn primary', type: 'submit' }, 'Đăng nhập');
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true; err.textContent = '';
        state.key = keyInput.value.trim();
        try {
          const res = await fetch('/api/admin/uploads/status', { headers: { 'x-admin-key': state.key } });
          if (res.status === 401) throw new Error('Khoá quản trị không đúng.');
          if (!res.ok) throw new Error(`Máy chủ trả lỗi ${res.status}.`);
          (remember.checked ? localStorage : sessionStorage).setItem(KEY_STORE, state.key);
          start();
        } catch (ex) {
          state.key = '';
          err.textContent = ex.message === 'Failed to fetch' ? 'Không kết nối được máy chủ.' : ex.message;
          submit.disabled = false;
        }
      },
    },
      // Ô tên ẩn để trình quản lý mật khẩu của trình duyệt lưu được khoá.
      h('input', { type: 'text', name: 'username', value: 'admin', autocomplete: 'username', hidden: true }),
      h('label', { class: 'field' }, h('span', {}, 'Khoá quản trị (ADMIN_API_KEY)'), keyInput),
      h('div', { style: 'margin-top:12px' }, h('label', { class: 'check' }, remember, 'Ghi nhớ trên máy này')),
      submit, err,
    );
    $app.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'panel' },
      h('h1', {}, 'Thiên Nga Store'), h('p', { class: 'muted' }, 'Trang quản trị'), form)));
    keyInput.focus();
  }

  // ── Khung chính ─────────────────────────────────────────────────────────────
  const TABS = [['products', 'Sản phẩm'], ['categories', 'Danh mục'], ['orders', 'Đơn hàng'], ['vouchers', 'Voucher'], ['charts', 'Bảng size']];

  function shell(content) {
    $app.replaceChildren(
      h('header', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Thiên Nga · Quản trị'),
        h('nav', { class: 'tabs' }, TABS.map(([id, label]) =>
          h('button', { class: 'tab' + (state.tab === id ? ' active' : ''), onclick: () => go(id) }, label))),
        h('button', { class: 'btn ghost sm', onclick: () => logout() }, 'Đăng xuất')),
      h('main', {}, content));
  }

  function go(tab) {
    state.tab = tab; state.editing = null;
    render();
  }

  function loading() { return h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Đang tải…'); }

  async function load(what, force) {
    try {
      if (what === 'products' && (force || !state.products)) {
        const [products, categories, charts] = await Promise.all([
          api('/products'), api('/admin/categories'), api('/size-charts').catch(() => []),
        ]);
        state.products = products; state.categories = categories; state.sizeCharts = charts || [];
        state.chartsLoaded = true;
      } else if (what === 'categories' && (force || !state.categories)) {
        state.categories = await api('/admin/categories');
      } else if (what === 'orders' && (force || !state.orders)) {
        state.orders = await api('/admin/orders');
      } else if (what === 'vouchers' && (force || !state.vouchers)) {
        state.vouchers = await api('/admin/vouchers');
      } else if (what === 'charts' && (force || !state.chartsLoaded)) {
        const [charts, categories] = await Promise.all([api('/size-charts'), state.categories || api('/admin/categories')]);
        state.sizeCharts = charts || []; state.categories = categories; state.chartsLoaded = true;
      }
    } catch (e) { toast(e.message, true); }
  }

  async function render() {
    if (!state.key) return renderLogin();
    if (state.editing) return FORMS[state.editing.kind]();
    const ready = { products: state.products, categories: state.categories, orders: state.orders, vouchers: state.vouchers, charts: state.chartsLoaded }[state.tab];
    if (!ready) { shell(loading()); await load(state.tab); if (!state.key) return; }
    LISTS[state.tab]();
  }

  function start() { render(); }

  // ── Ảnh có báo thiếu ────────────────────────────────────────────────────────
  function thumb(url, onMissing) {
    const box = h('div', { class: 'thumb' });
    if (!url) { box.classList.add('missing'); onMissing && onMissing(); return box; }
    const img = h('img', { src: url, alt: '', loading: 'lazy' });
    img.addEventListener('error', () => { box.classList.add('missing'); onMissing && onMissing(); });
    box.append(img);
    return box;
  }

  // ── Sản phẩm: danh sách ─────────────────────────────────────────────────────
  function renderProducts() {
    const f = state.productFilter;
    const all = state.products || [];
    const grid = h('div', { class: 'cards' });
    const count = h('span', { class: 'muted small' });
    const missingBadge = h('span', { class: 'badge warn' });

    function paint() {
      const q = slugify(f.q);
      const list = all.filter((p) =>
        (!q || slugify(p.title + ' ' + p.sku + ' ' + p.slug).includes(q)) &&
        (!f.missingOnly || state.missing.has(p.id)));
      grid.replaceChildren(...list.map(card));
      count.textContent = `${list.length} / ${all.length} sản phẩm`;
      if (!list.length) grid.replaceChildren(h('div', { class: 'empty', style: 'grid-column:1/-1' }, all.length ? 'Không có sản phẩm khớp bộ lọc.' : 'Chưa có sản phẩm nào.'));
    }
    function updateMissing() {
      missingBadge.textContent = `${state.missing.size} sản phẩm thiếu ảnh`;
      missingBadge.hidden = state.missing.size === 0;
    }
    function card(p) {
      const cat = (state.categories || []).find((c) => c.slug === p.categorySlug);
      return h('button', { class: 'card', onclick: () => editProduct(p.id) },
        thumb(p.image, () => { state.missing.add(p.id); updateMissing(); }),
        h('div', { class: 'body' },
          h('div', { class: 'title' }, p.title),
          h('div', { class: 'small muted' }, vnd(p.price), p.sku ? ' · ' + p.sku : ''),
          h('div', { class: 'badges' },
            cat && h('span', { class: 'badge' }, cat.name),
            p.isNew && h('span', { class: 'badge' }, 'Mới'),
            p.pinned && h('span', { class: 'badge' }, 'Ghim'),
            p.isSale && h('span', { class: 'badge' }, 'Giảm giá'),
            p.inStock === false && h('span', { class: 'badge bad' }, 'Hết hàng'))));
    }

    shell([
      h('div', { class: 'head' },
        h('h1', {}, 'Sản phẩm'), count, missingBadge,
        h('label', { class: 'check small' },
          h('input', { type: 'checkbox', checked: f.missingOnly, onchange: (e) => { f.missingOnly = e.target.checked; paint(); } }),
          'Chỉ hiện sản phẩm thiếu ảnh'),
        h('input', { type: 'search', placeholder: 'Tìm tên, mã…', value: f.q, style: 'width:200px', oninput: (e) => { f.q = e.target.value; paint(); } }),
        h('button', { class: 'btn primary', onclick: newProduct }, '+ Thêm sản phẩm')),
      grid,
    ]);
    updateMissing();
    paint();
  }

  function newProduct() {
    state.editing = {
      kind: 'product', isNew: true,
      data: {
        id: 'pdp-' + Date.now(), slug: '', sku: '', title: '', categorySlug: (state.categories[0] || {}).slug || '',
        collection: '', price: 0, originalPrice: null, image: '', images: [], colors: [], sizes: [],
        description: '', material: '', origin: 'Việt Nam', lining: '', fit: '', modelHeight: '',
        inStock: true, isSale: false, isNew: true, pinned: false, stock: 500, saleStartsAt: null, saleEndsAt: null, sizeChartId: '', tryOnImage: '',
      },
    };
    render();
  }

  async function editProduct(id) {
    shell(loading());
    try {
      const data = await api('/admin/products/' + encodeURIComponent(id));
      state.editing = { kind: 'product', isNew: false, data };
    } catch (e) { toast(e.message, true); }
    render();
  }

  // ── Sản phẩm: form ──────────────────────────────────────────────────────────
  function renderProductForm() {
    const { data: p, isNew } = state.editing;
    // Bản nháp đang sửa; chỉ gửi lên máy chủ khi bấm Lưu.
    const d = {
      ...p,
      imgs: [p.image, ...(p.images || [])].filter((u, i, a) => u && a.indexOf(u) === i),
      colors: (p.colors || []).map((c) => ({ ...c })),
      sizes: (p.sizes || []).map((s) => ({ ...s })),
    };
    let slugTouched = !isNew;
    let busy = 0;

    const text = (key, label, attrs) => h('label', { class: 'field' }, h('span', {}, label),
      h('input', { type: 'text', value: d[key] ?? '', oninput: (e) => { d[key] = e.target.value; }, ...attrs }));
    const num = (key, label, step = 1000) => h('label', { class: 'field' }, h('span', {}, label),
      h('input', { type: 'number', min: 0, step, value: d[key] ?? '', oninput: (e) => { d[key] = e.target.value === '' ? null : Number(e.target.value); } }));
    const check = (key, label) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: !!d[key], onchange: (e) => { d[key] = e.target.checked; } }), label);
    const toLocal = (iso) => { if (!iso) return ''; const t = new Date(iso); return new Date(t - t.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
    const when = (key, label) => h('label', { class: 'field' }, h('span', {}, label),
      h('input', { type: 'datetime-local', value: toLocal(d[key]), oninput: (e) => { d[key] = e.target.value ? new Date(e.target.value).toISOString() : null; } }));

    const slugInput = h('input', { type: 'text', value: d.slug, oninput: (e) => { slugTouched = true; d.slug = e.target.value; } });
    const titleInput = h('input', { type: 'text', value: d.title, oninput: (e) => {
      d.title = e.target.value;
      if (!slugTouched) { d.slug = slugify(d.title); slugInput.value = d.slug; }
    } });

    // Ảnh
    const imagesBox = h('div', { class: 'images' });
    const fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, hidden: true,
      onchange: (e) => { addFiles([...e.target.files]); e.target.value = ''; } });
    async function addFiles(files) {
      for (const file of files.filter((x) => x.type.startsWith('image/'))) {
        busy++; paintImages();
        try { d.imgs.push(await uploadImage(file, 'products')); }
        catch (e) { toast(`${file.name}: ${e.message}`, true); }
        busy--; paintImages();
      }
    }
    function move(i, by) { const j = i + by; if (j < 0 || j >= d.imgs.length) return; [d.imgs[i], d.imgs[j]] = [d.imgs[j], d.imgs[i]]; paintImages(); }
    function paintImages() {
      const drop = h('button', { class: 'drop', type: 'button', onclick: () => fileInput.click(),
        ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); },
        ondragleave: () => drop.classList.remove('over'),
        ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); } },
        busy ? [h('span', { class: 'spinner' }), h('span', { class: 'small' }, 'Đang tải lên…')] : [h('strong', {}, '+ Thêm ảnh'), h('span', { class: 'small' }, 'Bấm hoặc kéo thả, chọn được nhiều ảnh')]);
      imagesBox.replaceChildren(...d.imgs.map((url, i) => {
        const t = thumb(url);
        if (i === 0) t.append(h('span', { class: 'tag' }, 'Ảnh chính'));
        return h('div', { class: 'imgbox' + (i === 0 ? ' main' : '') }, t,
          h('div', { class: 'bar' },
            h('button', { class: 'btn ghost sm', type: 'button', title: 'Đưa lên trước', disabled: i === 0, onclick: () => move(i, -1) }, '←'),
            h('button', { class: 'btn ghost sm', type: 'button', title: 'Đưa ra sau', disabled: i === d.imgs.length - 1, onclick: () => move(i, 1) }, '→'),
            h('button', { class: 'btn ghost sm danger', type: 'button', title: 'Bỏ ảnh này', onclick: () => { d.imgs.splice(i, 1); paintImages(); } }, 'Bỏ')));
      }), drop);
    }

    // Màu và size
    const colorsBox = h('div', { class: 'rows' });
    function paintColors() {
      colorsBox.replaceChildren(...d.colors.map((c, i) => h('div', { class: 'row' },
        h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(c.code) ? c.code : '#000000', oninput: (e) => { c.code = e.target.value; paintColors(); } }),
        h('input', { type: 'text', placeholder: 'Tên màu', value: c.name, oninput: (e) => { c.name = e.target.value; } }),
        h('input', { type: 'text', placeholder: '#000000', value: c.code, style: 'max-width:110px', onchange: (e) => { c.code = e.target.value.trim(); paintColors(); } }),
        h('button', { class: 'btn ghost sm danger', type: 'button', onclick: () => { d.colors.splice(i, 1); paintColors(); } }, 'Bỏ'))),
        h('div', {}, h('button', { class: 'btn sm', type: 'button', onclick: () => { d.colors.push({ name: '', code: '#000000' }); paintColors(); } }, '+ Thêm màu')));
    }
    const sizesBox = h('div', { class: 'rows' });
    function paintSizes() {
      sizesBox.replaceChildren(...d.sizes.map((s, i) => h('div', { class: 'row' },
        h('input', { type: 'text', placeholder: 'Size', value: s.size, style: 'max-width:110px', oninput: (e) => { s.size = e.target.value; } }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.available !== false, onchange: (e) => { s.available = e.target.checked; } }), 'Còn hàng'),
        h('button', { class: 'btn ghost sm danger', type: 'button', onclick: () => { d.sizes.splice(i, 1); paintSizes(); } }, 'Bỏ'))),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm', type: 'button', onclick: () => { d.sizes.push({ size: '', available: true }); paintSizes(); } }, '+ Thêm size'),
          !d.sizes.length && h('button', { class: 'btn sm', type: 'button', onclick: () => { d.sizes = ['S', 'M', 'L', 'XL'].map((size) => ({ size, available: true })); paintSizes(); } }, 'Thêm nhanh S M L XL')));
    }

    const saveBtn = h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Tạo sản phẩm' : 'Lưu thay đổi');
    async function save(e) {
      e.preventDefault();
      if (busy) return toast('Ảnh đang tải lên, chờ một chút rồi lưu.', true);
      const problems = [];
      if (!d.title.trim()) problems.push('thiếu tên');
      if (!d.slug.trim()) problems.push('thiếu đường dẫn (slug)');
      if (!d.sku.trim()) problems.push('thiếu mã SKU');
      if (!d.imgs.length) problems.push('cần ít nhất một ảnh');
      if (!(Number(d.price) >= 0)) problems.push('giá không hợp lệ');
      if (!d.description.trim()) problems.push('thiếu mô tả');
      if (d.colors.some((c) => !c.name.trim())) problems.push('có màu chưa đặt tên');
      if (d.sizes.some((s) => !s.size.trim())) problems.push('có size để trống');
      if (problems.length) return toast('Chưa lưu được: ' + problems.join(', ') + '.', true);

      const body = {
        slug: slugify(d.slug), sku: d.sku.trim(), title: d.title.trim(), categorySlug: d.categorySlug || '',
        collection: (d.collection || '').trim() || 'Thiên Nga', price: Number(d.price),
        originalPrice: d.originalPrice === null || d.originalPrice === '' ? null : Number(d.originalPrice),
        image: d.imgs[0], images: d.imgs.slice(1),
        colors: d.colors.map((c) => ({ name: c.name.trim(), code: c.code })),
        sizes: d.sizes.map((s) => ({ size: s.size.trim(), available: s.available !== false })),
        description: d.description, material: d.material || '', origin: d.origin || '',
        lining: d.lining || '', fit: d.fit || '', modelHeight: d.modelHeight || '',
        inStock: !!d.inStock, isSale: !!d.isSale, isNew: !!d.isNew, pinned: !!d.pinned,
        stock: d.stock === '' || d.stock == null ? 500 : Math.max(0, Number(d.stock)),
        saleStartsAt: d.saleStartsAt || null, saleEndsAt: d.saleEndsAt || null,
        sizeChartId: d.sizeChartId || '', tryOnImage: d.tryOnImage || '',
      };
      if (body.originalPrice === null && isNew) delete body.originalPrice;
      saveBtn.disabled = true;
      try {
        if (isNew) await api('/admin/products', { method: 'POST', body: { productId: d.id, ...body } });
        else await api('/admin/products/' + encodeURIComponent(d.id), { method: 'PATCH', body });
        state.missing.delete(d.id);
        toast(isNew ? 'Đã tạo sản phẩm.' : 'Đã lưu.');
        state.editing = null;
        shell(loading());
        await load('products', true);
        render();
      } catch (ex) { toast(ex.message, true); saveBtn.disabled = false; }
    }
    async function remove() {
      if (!confirm(`Xoá hẳn sản phẩm "${p.title}"? Không khôi phục được.`)) return;
      try {
        await api('/admin/products/' + encodeURIComponent(p.id), { method: 'DELETE' });
        toast('Đã xoá sản phẩm.');
        state.editing = null; shell(loading()); await load('products', true); render();
      } catch (ex) { toast(ex.message, true); }
    }

    const select = (key, label, options) => h('label', { class: 'field' }, h('span', {}, label),
      h('select', { onchange: (e) => { d[key] = e.target.value; } },
        options.map(([v, l]) => h('option', { value: v, selected: (d[key] || '') === v }, l))));

    shell(h('form', { onsubmit: save },
      h('div', { class: 'head' },
        h('button', { class: 'btn', type: 'button', onclick: () => go('products') }, '← Danh sách'),
        h('h1', {}, isNew ? 'Thêm sản phẩm' : p.title)),
      h('div', { class: 'panel' }, h('h3', {}, 'Ảnh'), imagesBox, fileInput,
        h('p', { class: 'small muted', style: 'margin:10px 0 0' }, 'Ảnh đầu tiên là ảnh chính. Ảnh lớn được tự thu nhỏ về cạnh dài 2000px trước khi tải lên.')),
      h('div', { class: 'panel' }, h('h3', {}, 'Thông tin'),
        h('div', { class: 'grid' },
          h('label', { class: 'field' }, h('span', {}, 'Tên sản phẩm'), titleInput),
          h('div', { class: 'grid cols-3' },
            h('label', { class: 'field' }, h('span', {}, 'Đường dẫn (slug)'), slugInput),
            text('sku', 'Mã SKU'),
            select('categorySlug', 'Danh mục', [['', '— Không —'], ...(state.categories || []).map((c) => [c.slug, c.name])])),
          h('div', { class: 'grid cols-3' },
            num('price', 'Giá bán (₫)'), num('originalPrice', 'Giá gốc trước giảm (₫)'), text('collection', 'Bộ sưu tập')),
          h('div', { class: 'grid cols-3' },
            num('stock', 'Tồn kho (cái)', 1)),
          h('label', { class: 'field' }, h('span', {}, 'Mô tả'),
            h('textarea', { oninput: (e) => { d.description = e.target.value; } }, d.description || '')))),
      h('div', { class: 'panel' }, h('h3', {}, 'Trạng thái'),
        h('div', {}, check('inStock', 'Còn hàng'), check('isNew', 'Hàng mới'), check('isSale', 'Đang giảm giá'), check('pinned', 'Ghim lên đầu trang chủ')),
        h('div', { class: 'grid cols-2', style: 'margin-top:14px' },
          when('saleStartsAt', 'Giảm giá từ (để trống = ngay)'), when('saleEndsAt', 'Giảm giá đến (để trống = không hạn)'))),
      h('div', { class: 'grid cols-2' },
        h('div', { class: 'panel' }, h('h3', {}, 'Màu'), colorsBox),
        h('div', { class: 'panel' }, h('h3', {}, 'Size'), sizesBox,
          h('div', { style: 'margin-top:14px' }, select('sizeChartId', 'Bảng size', [['', '— Không —'], ...state.sizeCharts.map((c) => [c.id, c.name || c.id])])))),
      h('div', { class: 'panel' }, h('h3', {}, 'Chi tiết'),
        h('div', { class: 'grid cols-3' },
          text('material', 'Chất liệu'), text('origin', 'Xuất xứ'), text('lining', 'Lớp lót'),
          text('fit', 'Dáng'), text('modelHeight', 'Chiều cao người mẫu'))),
      h('div', { class: 'sticky-actions' },
        saveBtn,
        h('button', { class: 'btn', type: 'button', onclick: () => go('products') }, 'Huỷ'),
        h('span', { class: 'spacer' }),
        !isNew && h('a', { class: 'btn ghost', href: `https://www.${location.hostname.replace(/^(api|admin)\./, '')}/san-pham/${p.slug}`, target: '_blank', rel: 'noopener' }, 'Xem trên trang ↗'),
        !isNew && h('button', { class: 'btn danger', type: 'button', onclick: remove }, 'Xoá sản phẩm'))));
    paintImages(); paintColors(); paintSizes();
  }

  // ── Danh mục ────────────────────────────────────────────────────────────────
  function renderCategories() {
    const list = state.categories || [];
    const rows = list.map((c) => {
      const imgCell = h('td', {});
      if (c.image) {
        const img = h('img', { class: 'cat-thumb', src: c.image, alt: '' });
        img.addEventListener('error', () => img.replaceWith(h('div', { class: 'cat-thumb missing' }, 'Thiếu ảnh')));
        imgCell.append(img);
      } else imgCell.append(h('div', { class: 'cat-thumb missing' }, 'Thiếu ảnh'));
      const used = (state.products || []).filter((p) => p.categorySlug === c.slug).length;
      return h('tr', {}, imgCell,
        h('td', {}, h('strong', {}, c.name), h('div', { class: 'small muted' }, '/' + c.slug)),
        h('td', { class: 'small muted' }, c.description || ''),
        h('td', { class: 'num small muted' }, state.products ? `${used} sản phẩm` : ''),
        h('td', { class: 'num' }, h('button', { class: 'btn sm', onclick: () => { state.editing = { kind: 'category', isNew: false, data: c }; render(); } }, 'Sửa')));
    });
    shell([
      h('div', { class: 'head' }, h('h1', {}, 'Danh mục'), h('span', { class: 'muted small' }, `${list.length} danh mục`),
        h('button', { class: 'btn primary', onclick: () => { state.editing = { kind: 'category', isNew: true, data: { id: crypto.randomUUID(), slug: '', name: '', description: '', image: '' } }; render(); } }, '+ Thêm danh mục')),
      list.length
        ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Ảnh'), h('th', {}, 'Tên'), h('th', {}, 'Mô tả'), h('th', {}, ''), h('th', {}, ''))), h('tbody', {}, rows)))
        : h('div', { class: 'empty' }, 'Chưa có danh mục nào.'),
    ]);
  }

  function renderCategoryForm() {
    const { data: c, isNew } = state.editing;
    const d = { ...c };
    let slugTouched = !isNew;
    let pendingFile = null;
    const preview = h('div', { style: 'width:150px' });
    const paintPreview = (url) => preview.replaceChildren(thumb(url));
    const fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true, onchange: (e) => {
      pendingFile = e.target.files[0] || null;
      if (pendingFile) paintPreview(URL.createObjectURL(pendingFile));
    } });
    const slugInput = h('input', { type: 'text', value: d.slug, oninput: (e) => { slugTouched = true; d.slug = e.target.value; } });
    const saveBtn = h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Tạo danh mục' : 'Lưu thay đổi');

    async function save(e) {
      e.preventDefault();
      if (!d.name.trim() || !d.slug.trim()) return toast('Cần có tên và đường dẫn (slug).', true);
      saveBtn.disabled = true;
      try {
        const body = { slug: slugify(d.slug), name: d.name.trim(), description: d.description || '' };
        if (isNew) await api('/admin/categories', { method: 'POST', body: { categoryId: d.id, ...body } });
        else await api('/admin/categories/' + encodeURIComponent(d.id), { method: 'PATCH', body });
        if (pendingFile) {
          const form = new FormData();
          form.append('file', await shrinkImage(pendingFile));
          await api('/admin/categories/' + encodeURIComponent(d.id) + '/image', { method: 'POST', form });
        }
        toast('Đã lưu danh mục.');
        state.editing = null; shell(loading()); await load('categories', true); render();
      } catch (ex) { toast(ex.message, true); saveBtn.disabled = false; }
    }
    async function remove() {
      const used = (state.products || []).filter((p) => p.categorySlug === c.slug).length;
      if (!confirm(`Xoá danh mục "${c.name}"?` + (used ? ` ${used} sản phẩm đang thuộc danh mục này sẽ không còn danh mục.` : ''))) return;
      try {
        await api('/admin/categories/' + encodeURIComponent(c.id), { method: 'DELETE' });
        toast('Đã xoá danh mục.');
        state.editing = null; shell(loading()); await load('categories', true); render();
      } catch (ex) { toast(ex.message, true); }
    }

    shell(h('form', { onsubmit: save },
      h('div', { class: 'head' },
        h('button', { class: 'btn', type: 'button', onclick: () => go('categories') }, '← Danh sách'),
        h('h1', {}, isNew ? 'Thêm danh mục' : c.name)),
      h('div', { class: 'panel' },
        h('div', { class: 'grid' },
          h('div', { class: 'row', style: 'align-items:flex-start;gap:18px' }, preview,
            h('div', {}, h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, 'Chọn ảnh…'), fileInput,
              h('p', { class: 'small muted' }, 'Ảnh được tải lên khi bạn bấm Lưu.'))),
          h('div', { class: 'grid cols-2' },
            h('label', { class: 'field' }, h('span', {}, 'Tên danh mục'),
              h('input', { type: 'text', value: d.name, oninput: (e) => { d.name = e.target.value; if (!slugTouched) { d.slug = slugify(d.name); slugInput.value = d.slug; } } })),
            h('label', { class: 'field' }, h('span', {}, 'Đường dẫn (slug)'), slugInput)),
          h('label', { class: 'field' }, h('span', {}, 'Mô tả'),
            h('textarea', { style: 'min-height:80px', oninput: (e) => { d.description = e.target.value; } }, d.description || '')))),
      h('div', { class: 'sticky-actions' }, saveBtn,
        h('button', { class: 'btn', type: 'button', onclick: () => go('categories') }, 'Huỷ'),
        h('span', { class: 'spacer' }),
        !isNew && h('button', { class: 'btn danger', type: 'button', onclick: remove }, 'Xoá danh mục'))));
    paintPreview(d.image);
  }

  // ── Đơn hàng ────────────────────────────────────────────────────────────────
  function orderItemImage(url) {
    const img = h('img', { alt: '', loading: 'lazy' });
    if (url) { img.addEventListener('error', () => img.removeAttribute('src')); img.src = url; }
    return img;
  }

  function renderOrders() {
    const list = state.orders || [];
    const statusSelect = (order, field, labels) => h('select', {
      onchange: async (e) => {
        const value = e.target.value; const before = order[field];
        e.target.disabled = true;
        try {
          await api('/admin/orders/' + order.orderCode, { method: 'PATCH', body: { [field]: value } });
          order[field] = value; toast(`Đơn ${order.orderCode}: ${labels[value]}.`);
        } catch (ex) { e.target.value = before; toast(ex.message, true); }
        e.target.disabled = false;
      },
    }, Object.entries(labels).map(([v, l]) => h('option', { value: v, selected: order[field] === v }, l)));

    const body = h('tbody', {});
    for (const o of list) {
      const open = state.openOrder === o.orderCode;
      const a = o.shippingAddress || {}; const cu = o.customer || {};
      body.append(h('tr', {},
        h('td', {}, h('button', { class: 'btn ghost sm', onclick: () => { state.openOrder = open ? null : o.orderCode; renderOrders(); } }, (open ? '▾ ' : '▸ ') + o.orderCode),
          h('div', { class: 'small muted' }, fmtDate(o.createdAt))),
        h('td', {}, cu.name || '', h('div', { class: 'small muted' }, cu.phone || '')),
        h('td', { class: 'num' }, vnd(o.total), h('div', { class: 'small muted' }, o.paymentMethod || '')),
        h('td', {}, statusSelect(o, 'paymentStatus', PAYMENT_STATUS)),
        h('td', {}, statusSelect(o, 'orderStatus', ORDER_STATUS))));
      if (open) {
        body.append(h('tr', { class: 'detail' }, h('td', { colspan: 5 },
          h('div', { class: 'items' }, (o.items || []).map((it) => h('div', { class: 'item' },
            orderItemImage(it.image),
            h('div', {}, it.title, h('div', { class: 'small muted' }, [it.color, it.size].filter(Boolean).join(' · '), ` · SL ${it.quantity} · ${vnd(it.price)}`))))),
          h('div', { class: 'small' }, h('strong', {}, 'Giao tới: '), [a.address, a.ward, a.district, a.province].filter(Boolean).join(', ')),
          cu.email && h('div', { class: 'small' }, h('strong', {}, 'Email: '), cu.email),
          o.note && h('div', { class: 'small' }, h('strong', {}, 'Ghi chú: '), o.note),
          h('div', { class: 'small muted', style: 'margin-top:6px' },
            `Tạm tính ${vnd(o.subtotal)} · Phí giao ${vnd(o.shippingCost)}` + (o.voucherDiscount ? ` · Giảm ${vnd(o.voucherDiscount)} (${o.voucherCode})` : '') +
            (o.transferContent ? ` · Nội dung CK: ${o.transferContent}` : '')))));
      }
    }
    shell([
      h('div', { class: 'head' }, h('h1', {}, 'Đơn hàng'), h('span', { class: 'muted small' }, `${list.length} đơn`),
        h('button', { class: 'btn', onclick: async () => { shell(loading()); await load('orders', true); render(); } }, 'Tải lại')),
      list.length
        ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Mã đơn'), h('th', {}, 'Khách'), h('th', { class: 'num' }, 'Tổng'), h('th', {}, 'Thanh toán'), h('th', {}, 'Trạng thái'))), body))
        : h('div', { class: 'empty' }, 'Chưa có đơn hàng nào.'),
    ]);
  }

  // ── Dùng chung cho các form nhỏ ─────────────────────────────────────────────
  const toLocalInput = (iso) => { if (!iso) return ''; const t = new Date(iso); return new Date(t - t.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
  const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

  async function afterSave(tab, message) {
    toast(message);
    state.editing = null;
    shell(loading());
    await load(tab, true);
    render();
  }

  // ── Voucher ─────────────────────────────────────────────────────────────────
  function voucherState(v) {
    if (!v.isActive) return ['Đã tắt', 'bad'];
    if (new Date(v.expiresAt) < new Date()) return ['Hết hạn', 'bad'];
    if (v.maxUses != null && v.usedCount >= v.maxUses) return ['Hết lượt', 'bad'];
    return ['Đang chạy', 'ok'];
  }
  const voucherValue = (v) => (v.discountType === 'percentage' ? `${v.discount}%` : vnd(v.discount));

  function renderVouchers() {
    const list = state.vouchers || [];
    const rows = list.map((v) => {
      const [label, cls] = voucherState(v);
      return h('tr', {},
        h('td', {}, h('strong', {}, v.code), h('div', { class: 'small muted' }, v.description || '')),
        h('td', { class: 'num' }, voucherValue(v), h('div', { class: 'small muted' }, [v.minPurchase ? `Đơn từ ${vnd(v.minPurchase)}` : '', v.minItems ? `Từ ${v.minItems} sản phẩm` : ''].filter(Boolean).join(', ') || 'Không cần đơn tối thiểu')),
        h('td', { class: 'num' }, `${v.usedCount || 0}${v.maxUses != null ? ' / ' + v.maxUses : ''}`, h('div', { class: 'small muted' }, v.oncePerUser ? 'Mỗi khách 1 lần' : '')),
        h('td', {}, fmtDate(v.expiresAt)),
        h('td', {}, h('div', { class: 'badges', style: 'margin:0' }, h('span', { class: 'badge ' + cls }, label), h('span', { class: 'badge' }, v.isPublic ? 'Công khai' : 'Riêng tư'))),
        h('td', { class: 'num' }, h('button', { class: 'btn sm', onclick: () => { state.editing = { kind: 'voucher', isNew: false, data: v }; render(); } }, 'Sửa')));
    });
    shell([
      h('div', { class: 'head' }, h('h1', {}, 'Voucher'), h('span', { class: 'muted small' }, `${list.length} mã`),
        h('button', { class: 'btn primary', onclick: () => {
          const inAMonth = new Date(Date.now() + 30 * 864e5); inAMonth.setHours(23, 59, 0, 0);
          state.editing = { kind: 'voucher', isNew: true, data: { id: 'v-' + Date.now(), code: '', description: '', discount: 10, discountType: 'percentage', minPurchase: null, maxUses: null, usedCount: 0, expiresAt: inAMonth.toISOString(), isActive: true, oncePerUser: false, isPublic: true } };
          render();
        } }, '+ Thêm voucher')),
      list.length
        ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Mã'), h('th', { class: 'num' }, 'Giảm'), h('th', { class: 'num' }, 'Đã dùng'), h('th', {}, 'Hết hạn'), h('th', {}, 'Trạng thái'), h('th', {}, ''))), h('tbody', {}, rows)))
        : h('div', { class: 'empty' }, 'Chưa có voucher nào.'),
    ]);
  }

  function renderVoucherForm() {
    const { data: v, isNew } = state.editing;
    const d = { ...v };
    const saveBtn = h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Tạo voucher' : 'Lưu thay đổi');
    const unit = h('span', {});
    const paintUnit = () => { unit.textContent = d.discountType === 'percentage' ? 'Mức giảm (%)' : 'Mức giảm (₫)'; };
    const check = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!d[key], onchange: (e) => { d[key] = e.target.checked; } }), label);

    async function save(e) {
      e.preventDefault();
      const code = (d.code || '').trim().toUpperCase();
      const problems = [];
      if (!/^[A-Z0-9_-]{3,30}$/.test(code)) problems.push('mã phải dài 3–30 ký tự, chỉ gồm chữ không dấu, số, gạch');
      if (!(d.description || '').trim()) problems.push('thiếu mô tả');
      if (!(Number(d.discount) > 0)) problems.push('mức giảm phải lớn hơn 0');
      if (d.discountType === 'percentage' && Number(d.discount) > 100) problems.push('giảm theo % không quá 100');
      if (!d.expiresAt) problems.push('thiếu ngày hết hạn');
      if (problems.length) return toast('Chưa lưu được: ' + problems.join('; ') + '.', true);
      const body = {
        code, description: d.description.trim(), discount: Number(d.discount), discountType: d.discountType,
        minPurchase: numOrNull(d.minPurchase), minItems: numOrNull(d.minItems), maxUses: numOrNull(d.maxUses), expiresAt: d.expiresAt,
        isActive: !!d.isActive, oncePerUser: !!d.oncePerUser, isPublic: !!d.isPublic,
      };
      if (isNew) for (const k of ['minPurchase', 'minItems', 'maxUses']) if (body[k] === null) delete body[k];
      saveBtn.disabled = true;
      try {
        if (isNew) await api('/admin/vouchers', { method: 'POST', body: { voucherId: d.id, ...body } });
        else await api('/admin/vouchers/' + encodeURIComponent(d.id), { method: 'PATCH', body });
        await afterSave('vouchers', isNew ? 'Đã tạo voucher.' : 'Đã lưu voucher.');
      } catch (ex) { toast(ex.message, true); saveBtn.disabled = false; }
    }
    async function remove() {
      if (!confirm(`Xoá hẳn voucher "${v.code}"? Muốn tạm ngừng thì bỏ tick "Đang bật" là đủ.`)) return;
      try { await api('/admin/vouchers/' + encodeURIComponent(v.id), { method: 'DELETE' }); await afterSave('vouchers', 'Đã xoá voucher.'); }
      catch (ex) { toast(ex.message, true); }
    }

    shell(h('form', { onsubmit: save },
      h('div', { class: 'head' },
        h('button', { class: 'btn', type: 'button', onclick: () => go('vouchers') }, '← Danh sách'),
        h('h1', {}, isNew ? 'Thêm voucher' : v.code)),
      h('div', { class: 'panel' }, h('div', { class: 'grid' },
        h('div', { class: 'grid cols-2' },
          field('Mã (khách nhập ở trang thanh toán)', h('input', { type: 'text', value: d.code, style: 'text-transform:uppercase', oninput: (e) => { d.code = e.target.value; } })),
          field('Mô tả hiển thị cho khách', h('input', { type: 'text', value: d.description, oninput: (e) => { d.description = e.target.value; } }))),
        h('div', { class: 'grid cols-3' },
          field('Kiểu giảm', h('select', { onchange: (e) => { d.discountType = e.target.value; paintUnit(); } },
            h('option', { value: 'percentage', selected: d.discountType === 'percentage' }, 'Theo phần trăm'),
            h('option', { value: 'fixed', selected: d.discountType === 'fixed' }, 'Số tiền cố định'))),
          h('label', { class: 'field' }, unit, h('input', { type: 'number', min: 0, value: d.discount ?? '', oninput: (e) => { d.discount = e.target.value; } })),
          field('Đơn tối thiểu (₫, để trống = không cần)', h('input', { type: 'number', min: 0, step: 1000, value: d.minPurchase ?? '', oninput: (e) => { d.minPurchase = e.target.value; } }))),
        h('div', { class: 'grid cols-3' },
          field('Hết hạn lúc', h('input', { type: 'datetime-local', value: toLocalInput(d.expiresAt), oninput: (e) => { d.expiresAt = e.target.value ? new Date(e.target.value).toISOString() : ''; } })),
          field('Số sản phẩm tối thiểu trong đơn (để trống = không cần)', h('input', { type: 'number', min: 1, step: 1, value: d.minItems ?? '', oninput: (e) => { d.minItems = e.target.value; } })),
          field('Số lượt tối đa (để trống = không giới hạn)', h('input', { type: 'number', min: 0, value: d.maxUses ?? '', oninput: (e) => { d.maxUses = e.target.value; } })),
          field('Đã dùng', h('input', { type: 'text', value: String(d.usedCount || 0), disabled: true }))),
        h('div', {}, check('isActive', 'Đang bật'), check('isPublic', 'Công khai (hiện trên trang; bỏ tick thì khách phải tự nhập mã)'), check('oncePerUser', 'Mỗi khách chỉ dùng 1 lần')))),
      h('div', { class: 'sticky-actions' }, saveBtn,
        h('button', { class: 'btn', type: 'button', onclick: () => go('vouchers') }, 'Huỷ'),
        h('span', { class: 'spacer' }),
        !isNew && h('button', { class: 'btn danger', type: 'button', onclick: remove }, 'Xoá voucher'))));
    paintUnit();
  }

  // ── Bảng size ───────────────────────────────────────────────────────────────
  const CHART_COLS = [['size', 'Size'], ['bust', 'Ngực (cm)'], ['waist', 'Eo (cm)'], ['hip', 'Hông (cm)'], ['heightMin', 'Cao từ (cm)'], ['heightMax', 'Cao đến (cm)']];

  function renderCharts() {
    const list = state.sizeCharts || [];
    const catName = (slug) => ((state.categories || []).find((c) => c.slug === slug) || {}).name;
    const rows = list.map((c) => h('tr', {},
      h('td', {}, h('strong', {}, c.name), h('div', { class: 'small muted' }, c.description || '')),
      h('td', {}, c.categorySlug ? (catName(c.categorySlug) || c.categorySlug) : h('span', { class: 'muted' }, '—')),
      h('td', {}, (c.rows || []).map((r) => r.size).join(' · ')),
      h('td', {}, c.isDefault && h('span', { class: 'badge ok' }, 'Mặc định')),
      h('td', { class: 'num' }, h('button', { class: 'btn sm', onclick: () => { state.editing = { kind: 'chart', isNew: false, data: c }; render(); } }, 'Sửa'))));
    shell([
      h('div', { class: 'head' }, h('h1', {}, 'Bảng size'), h('span', { class: 'muted small' }, `${list.length} bảng`),
        h('button', { class: 'btn primary', onclick: () => {
          state.editing = { kind: 'chart', isNew: true, data: { id: 'sc-' + Date.now(), slug: '', name: '', categorySlug: '', description: '', isDefault: !list.length,
            rows: ['S', 'M', 'L', 'XL'].map((size) => ({ size, bust: '', waist: '', hip: '', heightMin: '', heightMax: '' })) } };
          render();
        } }, '+ Thêm bảng size')),
      h('p', { class: 'small muted', style: 'margin:-6px 0 14px' }, 'Sản phẩm dùng bảng size được gán riêng; nếu không có thì lấy bảng của danh mục, rồi tới bảng mặc định.'),
      list.length
        ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Tên'), h('th', {}, 'Danh mục'), h('th', {}, 'Các size'), h('th', {}, ''), h('th', {}, ''))), h('tbody', {}, rows)))
        : h('div', { class: 'empty' }, 'Chưa có bảng size nào.'),
    ]);
  }

  function renderChartForm() {
    const { data: c, isNew } = state.editing;
    const d = { ...c, rows: (c.rows || []).map((r) => ({ ...r })) };
    let slugTouched = !isNew;
    const slugInput = h('input', { type: 'text', value: d.slug, oninput: (e) => { slugTouched = true; d.slug = e.target.value; } });
    const saveBtn = h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Tạo bảng size' : 'Lưu thay đổi');
    const tbody = h('tbody', {});
    function paintRows() {
      tbody.replaceChildren(...d.rows.map((r, i) => h('tr', {},
        CHART_COLS.map(([key]) => h('td', {}, h('input', key === 'size'
          ? { type: 'text', value: r.size ?? '', style: 'min-width:70px', oninput: (e) => { r.size = e.target.value; } }
          : { type: 'number', min: 0, step: 0.5, value: r[key] ?? '', style: 'min-width:80px', oninput: (e) => { r[key] = e.target.value; } }))),
        h('td', { class: 'num' }, h('button', { class: 'btn ghost sm danger', type: 'button', onclick: () => { d.rows.splice(i, 1); paintRows(); } }, 'Bỏ')))));
    }

    async function save(e) {
      e.preventDefault();
      const problems = [];
      if (!d.name.trim()) problems.push('thiếu tên');
      if (!d.slug.trim()) problems.push('thiếu đường dẫn (slug)');
      if (!d.rows.length) problems.push('cần ít nhất một dòng size');
      const rows = d.rows.map((r) => ({ size: String(r.size || '').trim(), bust: Number(r.bust), waist: Number(r.waist), hip: Number(r.hip), heightMin: Number(r.heightMin), heightMax: Number(r.heightMax) }));
      rows.forEach((r, i) => {
        const raw = d.rows[i];
        if (!r.size) problems.push(`dòng ${i + 1} thiếu tên size`);
        else if (CHART_COLS.slice(1).some(([k]) => raw[k] === '' || raw[k] == null || !(r[k] >= 0))) problems.push(`size ${r.size} còn ô số đo trống`);
        else if (r.heightMin > r.heightMax) problems.push(`size ${r.size}: "cao từ" lớn hơn "cao đến"`);
      });
      if (new Set(rows.map((r) => r.size.toUpperCase())).size !== rows.length) problems.push('có size bị trùng');
      if (problems.length) return toast('Chưa lưu được: ' + problems.join('; ') + '.', true);
      const body = { slug: slugify(d.slug), name: d.name.trim(), categorySlug: d.categorySlug || '', description: d.description || '', rows, isDefault: !!d.isDefault };
      saveBtn.disabled = true;
      try {
        if (isNew) await api('/admin/size-charts', { method: 'POST', body: { sizeChartId: d.id, ...body } });
        else await api('/admin/size-charts/' + encodeURIComponent(d.id), { method: 'PATCH', body });
        await afterSave('charts', isNew ? 'Đã tạo bảng size.' : 'Đã lưu bảng size.');
      } catch (ex) { toast(ex.message, true); saveBtn.disabled = false; }
    }
    async function remove() {
      const used = (state.products || []).filter((p) => p.sizeChartId === c.id).length;
      if (!confirm(`Xoá bảng size "${c.name}"?` + (used ? ` ${used} sản phẩm đang gán bảng này sẽ chuyển sang bảng của danh mục hoặc bảng mặc định.` : ''))) return;
      try { await api('/admin/size-charts/' + encodeURIComponent(c.id), { method: 'DELETE' }); await afterSave('charts', 'Đã xoá bảng size.'); }
      catch (ex) { toast(ex.message, true); }
    }

    shell(h('form', { onsubmit: save },
      h('div', { class: 'head' },
        h('button', { class: 'btn', type: 'button', onclick: () => go('charts') }, '← Danh sách'),
        h('h1', {}, isNew ? 'Thêm bảng size' : c.name)),
      h('div', { class: 'panel' }, h('div', { class: 'grid' },
        h('div', { class: 'grid cols-3' },
          field('Tên bảng', h('input', { type: 'text', value: d.name, oninput: (e) => { d.name = e.target.value; if (!slugTouched) { d.slug = slugify(d.name); slugInput.value = d.slug; } } })),
          field('Đường dẫn (slug)', slugInput),
          field('Áp cho danh mục', h('select', { onchange: (e) => { d.categorySlug = e.target.value; } },
            [['', '— Không gắn danh mục —'], ...(state.categories || []).map((x) => [x.slug, x.name])].map(([val, label]) => h('option', { value: val, selected: (d.categorySlug || '') === val }, label))))),
        field('Ghi chú', h('input', { type: 'text', value: d.description || '', oninput: (e) => { d.description = e.target.value; } })),
        h('div', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!d.isDefault, onchange: (e) => { d.isDefault = e.target.checked; } }), 'Bảng mặc định (dùng khi sản phẩm và danh mục không có bảng riêng)')))),
      h('div', { class: 'panel' }, h('h3', {}, 'Số đo theo size'),
        h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, CHART_COLS.map(([, label]) => h('th', {}, label)), h('th', {}, ''))), tbody)),
        h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { d.rows.push({ size: '', bust: '', waist: '', hip: '', heightMin: '', heightMax: '' }); paintRows(); } }, '+ Thêm dòng'))),
      h('div', { class: 'sticky-actions' }, saveBtn,
        h('button', { class: 'btn', type: 'button', onclick: () => go('charts') }, 'Huỷ'),
        h('span', { class: 'spacer' }),
        !isNew && h('button', { class: 'btn danger', type: 'button', onclick: remove }, 'Xoá bảng size'))));
    paintRows();
  }

  const LISTS = { products: renderProducts, categories: renderCategories, orders: renderOrders, vouchers: renderVouchers, charts: renderCharts };
  const FORMS = { product: renderProductForm, category: renderCategoryForm, voucher: renderVoucherForm, chart: renderChartForm };

  start();
})();
