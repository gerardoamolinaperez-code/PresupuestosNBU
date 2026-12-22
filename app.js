// ===== Presupuesto Laboratorio NBU =====

const STORAGE_KEYS = {
  ubInterno: 'nbu_ub_interno',
  ubDerivacion: 'nbu_ub_derivacion',
  logo: 'nbu_logo',
  overrides: 'nbu_overrides',
  adminPass: 'nbu_admin_pass'
};

const DEFAULT_ADMIN_PASS = 'laboratorio';
const THEME_STORAGE_KEY = 'nbu_theme_preference';

let practicesDB = [];       // base + overrides
let budgetItems = [];       // current budget lines
let nameSearchTimeout = null;
let adminDraft = new Map();

let codeCandidate = null;   // single matching practice for code input
let nameMatches = [];       // list of matching practices for name input
let nameActiveIndex = -1;   // highlighted index in name suggestions

// ---------- Utils ----------
function formatMoney(value) {
  if (isNaN(value) || value === null || value === undefined) return '$0';
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(Math.round(Number(value)));
}

function parseMoney(str) {
  if (str === null || str === undefined || String(str).trim() === '') return 0;
  let cleaned = String(str).replace(/[$\s]/g, '').trim();
  if (!/^-?[\d.,]+$/.test(cleaned)) return NaN;

  if (cleaned.includes(',') && cleaned.includes('.')) {
    // Ej: 1.234,56 -> 1234.56
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    // Ej: 1234,56 -> 1234.56
    if ((cleaned.match(/,/g) || []).length > 1) return NaN;
    cleaned = cleaned.replace(',', '.');
  } else if (cleaned.includes('.')) {
    const dotCount = (cleaned.match(/\./g) || []).length;
    if (dotCount > 1) {
      // Ej: 1.234.567 -> 1234567
      const parts = cleaned.split('.');
      if (parts.slice(1).some(part => part.length !== 3)) return NaN;
      cleaned = parts.join('');
    } else {
      // Un solo punto: si tiene exactamente 3 dígitos después (ej: 2.000), es separador de miles
      const [intPart, decPart] = cleaned.split('.');
      if (intPart !== '0' && intPart !== '-0' && decPart.length === 3) {
        cleaned = intPart + decPart;
      }
    }
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

// Parser específico para UB de prácticas (permite decimales con coma o punto)
function parseUB(str) {
  if (str === null || str === undefined || String(str).trim() === '') return 0;
  let cleaned = String(str).replace(/\s/g, '').trim();
  if (!/^-?[\d.,]+$/.test(cleaned)) return NaN;

  if (cleaned.includes(',') && cleaned.includes('.')) {
    // Si tiene ambos, el último separador suele ser el decimal
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    if ((cleaned.match(/,/g) || []).length > 1) return NaN;
    cleaned = cleaned.replace(',', '.');
  } else if (cleaned.includes('.')) {
    if ((cleaned.match(/\./g) || []).length > 1) return NaN;
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function formatNumberAR(num) {
  const rounded = Math.round(Number(num) || 0);
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(rounded);
}

function formatUBNumber(num) {
  const val = Number(num) || 0;
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4
  }).format(val);
}

function showToast(msg, type = 'success') {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.className = 'toast visible ' + type;
  setTimeout(() => toast.classList.remove('visible'), 2500);
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ---------- Data ----------
async function loadPractices() {
  try {
    const res = await fetch('./practices.json');
    if (!res.ok) throw new Error(`HTTP ${res.status} al cargar practices.json`);
    const base = await res.json();
    if (!Array.isArray(base)) throw new Error('El nomenclador debe ser una lista');
    const seenCodes = new Set();
    base.forEach((p, index) => {
      if (!p || typeof p.code !== 'string' || !p.code.trim() || typeof p.name !== 'string' || !p.name.trim() || !Number.isFinite(Number(p.ub)) || Number(p.ub) < 0) {
        throw new Error(`Registro inválido en la posición ${index + 1}`);
      }
      if (seenCodes.has(p.code)) throw new Error(`Código duplicado: ${p.code}`);
      seenCodes.add(p.code);
    });
    let overrides;
    try { overrides = JSON.parse(localStorage.getItem(STORAGE_KEYS.overrides) || '{}'); }
    catch { overrides = {}; localStorage.removeItem(STORAGE_KEYS.overrides); }
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) overrides = {};

    practicesDB = base.map(p => {
      const ov = overrides[p.code];
      return {
        code: p.code,
        name: (typeof ov?.name === 'string' && ov.name.trim()) ? ov.name.trim() : p.name,
        ub: (Number.isFinite(Number(ov?.ub)) && Number(ov.ub) >= 0) ? Number(ov.ub) : Number(p.ub)
      };
    });

    Object.keys(overrides).forEach(code => {
      const ov = overrides[code];
      if (/^[A-Za-z0-9_-]{1,40}$/.test(code) && !practicesDB.find(p => p.code === code) &&
          ov && typeof ov.name === 'string' && ov.name.trim() && Number.isFinite(Number(ov.ub)) && Number(ov.ub) >= 0) {
        practicesDB.push({ code, name: ov.name.trim(), ub: Number(ov.ub) });
      }
    });

    practicesDB.sort((a, b) => a.code.localeCompare(b.code));
  } catch (e) {
    console.error('Error loading practices', e);
    showToast('Error al cargar el nomenclador', 'error');
  }
}

function getPracticeByCode(code) {
  return practicesDB.find(p => p.code === code);
}

// ---------- UB Config ----------
function loadUBValues() {
  const interno = localStorage.getItem(STORAGE_KEYS.ubInterno);
  const derivacion = localStorage.getItem(STORAGE_KEYS.ubDerivacion);
  if (interno !== null) document.getElementById('ubInterno').value = interno;
  if (derivacion !== null) document.getElementById('ubDerivacion').value = derivacion;
}

function saveUBValues() {
  localStorage.setItem(STORAGE_KEYS.ubInterno, document.getElementById('ubInterno').value);
  localStorage.setItem(STORAGE_KEYS.ubDerivacion, document.getElementById('ubDerivacion').value);
}

function getUBInterno() {
  return parseMoney(document.getElementById('ubInterno').value);
}

function getUBDerivacion() {
  return parseMoney(document.getElementById('ubDerivacion').value);
}

// ---------- Logo ----------
function loadLogo() {
  const data = localStorage.getItem(STORAGE_KEYS.logo);
  const img = document.getElementById('logoPreview');
  const btnRemove = document.getElementById('btnRemoveLogo');
  if (data) {
    img.src = data;
    img.style.display = 'block';
    btnRemove.style.display = 'inline-flex';
  } else {
    img.style.display = 'none';
    btnRemove.style.display = 'none';
  }
}

function handleLogoUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('Seleccioná un archivo de imagen válido', 'error');
    e.target.value = '';
    return;
  }
  if (file.size > 700 * 1024) {
    showToast('La imagen es muy grande (máx. 700 KB)', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      localStorage.setItem(STORAGE_KEYS.logo, ev.target.result);
      loadLogo();
      showToast('Logo actualizado');
    } catch (error) {
      showToast('No hay espacio suficiente para guardar el logo', 'error');
    }
  };
  reader.readAsDataURL(file);
}

function removeLogo() {
  localStorage.removeItem(STORAGE_KEYS.logo);
  document.getElementById('logoInput').value = '';
  loadLogo();
  showToast('Logo eliminado');
}

// ---------- Budget ----------
function initBudget() {
  budgetItems = [];
  const acto = getPracticeByCode('660001') || { code: '660001', name: 'ACTO BIOQUÍMICO', ub: 6.0 };
  budgetItems.push({
    id: uid(),
    code: acto.code,
    name: acto.name,
    ub: acto.ub,
    derivacion: false,
    locked: true
  });
  renderBudget();
}

function addPractice(practice, sourceInput = null) {
  const exists = budgetItems.some(i => i.code === practice.code);
  if (exists) {
    if (!confirm(`La práctica ${practice.code} ya está en el presupuesto.\n¿Desea agregarla de nuevo?`)) {
      return;
    }
  }

  budgetItems.push({
    id: uid(),
    code: practice.code,
    name: practice.name,
    ub: practice.ub,
    derivacion: false,
    locked: false
  });
  renderBudget();

  const codeInput = document.getElementById('codeSearchInput');
  const nameInput = document.getElementById('nameSearchInput');
  codeInput.value = '';
  nameInput.value = '';
  codeCandidate = null;
  nameMatches = [];
  nameActiveIndex = -1;
  document.getElementById('codeSuggestions').classList.remove('visible');
  document.getElementById('nameSuggestions').classList.remove('visible');

  if (sourceInput) {
    sourceInput.focus();
  }
}

function removePractice(id) {
  const item = budgetItems.find(i => i.id === id);
  if (item && item.locked) return;
  budgetItems = budgetItems.filter(i => i.id !== id);
  renderBudget();
}

function updateItemUB(id, value) {
  const item = budgetItems.find(i => i.id === id);
  if (!item) return;
  const parsed = parseUB(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    showToast('Ingresá una cantidad UB válida (cero o mayor)', 'error');
    renderBudget();
    return;
  }
  item.ub = parsed;
  renderBudget(false);
}

function toggleDerivacion(id) {
  const item = budgetItems.find(i => i.id === id);
  if (!item) return;
  item.derivacion = !item.derivacion;
  renderBudget(false);
}

function calcItemCost(item) {
  const rate = item.derivacion ? getUBDerivacion() : getUBInterno();
  return (item.ub || 0) * rate;
}

function calcTotal() {
  return budgetItems.reduce((sum, item) => sum + calcItemCost(item), 0);
}

/** Aplica descuento de cobertura de obra social sobre el total. Nunca retorna negativo. */
function applyCobertura(total) {
  const modeEl = document.querySelector('input[name="coberturaMode"]:checked');
  const mode = modeEl ? modeEl.value : 'pct';
  const raw = document.getElementById('coberturaValor')?.value ?? '0';
  let result = total;

  if (mode === 'pct') {
    const pct = parseUB(raw);
    if (Number.isFinite(pct) && pct > 0) {
      result = total * (1 - Math.min(pct, 100) / 100);
    }
  } else {
    const monto = parseMoney(raw);
    if (Number.isFinite(monto) && monto > 0) {
      result = total - monto;
    }
  }

  return Math.max(0, result);
}

function getCoberturaMode() {
  const el = document.querySelector('input[name="coberturaMode"]:checked');
  return el ? el.value : 'pct';
}

function updateCoberturaLabel() {
  const label = document.getElementById('coberturaValorLabel');
  if (!label) return;
  label.textContent = getCoberturaMode() === 'fijo' ? 'Descuento ($)' : 'Descuento (%)';
}

function resetCobertura() {
  const pctRadio = document.getElementById('coberturaPct');
  if (pctRadio) pctRadio.checked = true;
  const valor = document.getElementById('coberturaValor');
  if (valor) valor.value = '0';
  updateCoberturaLabel();
}

function renderBudget(full = true) {
  const tbody = document.getElementById('practicesBody');

  if (full) {
    tbody.innerHTML = '';
    if (budgetItems.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-msg">No hay prácticas agregadas</td></tr>`;
    } else {
      budgetItems.forEach(item => {
        const tr = document.createElement('tr');
        tr.dataset.id = item.id;
        const cost = calcItemCost(item);

        tr.innerHTML = `
          <td class="code">${escapeHtml(item.code)}</td>
          <td class="name">${escapeHtml(item.name)}</td>
          <td class="no-print">
            <input type="text" class="ub-input" value="${formatUBNumber(item.ub)}" data-id="${item.id}" inputmode="decimal">
          </td>
          <td class="no-print">
            <div class="checkbox-wrap">
              <input type="checkbox" ${item.derivacion ? 'checked' : ''} data-id="${item.id}" title="Derivación">
            </div>
          </td>
          <td class="cost no-print">${formatMoney(cost)}</td>
          <td class="no-print">
            <button class="btn-remove" data-id="${item.id}" ${item.locked ? 'disabled' : ''} title="Quitar">✕</button>
          </td>
        `;
        tbody.appendChild(tr);
      });

      tbody.querySelectorAll('.ub-input').forEach(input => {
        input.addEventListener('change', (e) => {
          updateItemUB(e.target.dataset.id, e.target.value);
        });
        input.addEventListener('blur', (e) => {
          const parsed = parseUB(e.target.value);
          if (Number.isFinite(parsed) && parsed >= 0) {
            e.target.value = formatUBNumber(parsed);
          }
        });
      });

      tbody.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        cb.addEventListener('change', (e) => {
          toggleDerivacion(e.target.dataset.id);
        });
      });

      tbody.querySelectorAll('.btn-remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
          removePractice(e.currentTarget.dataset.id);
        });
      });
    }
  } else {
    tbody.querySelectorAll('tr').forEach(tr => {
      const id = tr.dataset.id;
      const item = budgetItems.find(i => i.id === id);
      if (!item) return;
      const costCell = tr.querySelector('.cost');
      if (costCell) costCell.textContent = formatMoney(calcItemCost(item));
    });
  }

  const total = calcTotal();
  document.getElementById('totalCalculado').textContent = formatMoney(total);

  const totalInput = document.getElementById('totalACobrar');
  if (!totalInput.dataset.touched) {
    totalInput.value = formatNumberAR(applyCobertura(total));
  }
}

// ---------- Search ----------
function expandShortCode(rawValue) {
  const digits = String(rawValue || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 6) return digits.slice(0, 6);
  if (digits.length === 5) return '6' + digits;
  // 1 digit -> 66000 + d
  // 2 digits -> 6600 + dd
  // 3 digits -> 660 + ddd
  // 4 digits -> 66 + dddd
  return '66' + '0'.repeat(4 - digits.length) + digits;
}

function handleCodeSearch(rawQuery) {
  const box = document.getElementById('codeSuggestions');
  const digits = String(rawQuery || '').replace(/\D/g, '');
  codeCandidate = null;

  if (!digits) {
    box.classList.remove('visible');
    box.innerHTML = '';
    return;
  }

  const expandedCode = expandShortCode(digits);
  const practice = getPracticeByCode(expandedCode);

  if (!practice) {
    box.innerHTML = `<div class="suggestion-item" style="cursor:default;color:var(--text-muted)">Sin coincidencia para ${escapeHtml(expandedCode)}</div>`;
    box.classList.add('visible');
    return;
  }

  codeCandidate = practice;
  box.innerHTML = `
    <div class="suggestion-item active" data-code="${escapeHtml(practice.code)}">
      <span class="suggestion-code">${escapeHtml(practice.code)}</span>
      <span class="suggestion-name">${escapeHtml(practice.name)}</span>
    </div>
  `;
  box.classList.add('visible');

  const itemEl = box.querySelector('.suggestion-item[data-code]');
  if (itemEl) {
    itemEl.addEventListener('click', () => {
      addPractice(practice, document.getElementById('codeSearchInput'));
    });
  }
}

function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function updateNameActiveHighlight() {
  const box = document.getElementById('nameSuggestions');
  const items = box.querySelectorAll('.suggestion-item[data-code]');
  items.forEach((el, idx) => {
    const isActive = idx === nameActiveIndex;
    el.classList.toggle('active', isActive);
    if (isActive) {
      el.scrollIntoView({ block: 'nearest' });
    }
  });
}

function handleNameSearch(rawQuery) {
  const box = document.getElementById('nameSuggestions');
  const query = normalizeText(rawQuery).trim();
  nameMatches = [];
  nameActiveIndex = -1;

  if (query.length < 1) {
    box.classList.remove('visible');
    box.innerHTML = '';
    return;
  }

  nameMatches = practicesDB
    .filter(p => normalizeText(p.name).includes(query))
    .slice(0, 30);

  if (nameMatches.length === 0) {
    box.innerHTML = `<div class="suggestion-item" style="cursor:default;color:var(--text-muted)">Sin resultados</div>`;
    box.classList.add('visible');
    return;
  }

  nameActiveIndex = 0;
  box.innerHTML = nameMatches.map((p, idx) => `
    <div class="suggestion-item ${idx === 0 ? 'active' : ''}" data-code="${escapeHtml(p.code)}" data-index="${idx}">
      <span class="suggestion-code">${escapeHtml(p.code)}</span>
      <span class="suggestion-name">${escapeHtml(p.name)}</span>
    </div>
  `).join('');
  box.classList.add('visible');

  box.querySelectorAll('.suggestion-item[data-code]').forEach(el => {
    el.addEventListener('click', () => {
      const practice = getPracticeByCode(el.dataset.code);
      if (practice) addPractice(practice, document.getElementById('nameSearchInput'));
    });
  });
}

// ---------- Clear ----------
function clearBudget() {
  if (!confirm('¿Limpiar el presupuesto actual?\nSe mantendrán los valores de UB y el logo.')) return;

  document.getElementById('apellido').value = '';
  document.getElementById('nombre').value = '';
  document.getElementById('fechaNac').value = '';
  document.getElementById('dni').value = '';
  document.getElementById('celular').value = '';
  document.getElementById('codeSearchInput').value = '';
  document.getElementById('nameSearchInput').value = '';
  codeCandidate = null;
  nameMatches = [];
  nameActiveIndex = -1;
  document.getElementById('codeSuggestions').classList.remove('visible');
  document.getElementById('nameSuggestions').classList.remove('visible');

  const totalInput = document.getElementById('totalACobrar');
  totalInput.value = '';
  delete totalInput.dataset.touched;

  resetCobertura();
  initBudget();
  showToast('Presupuesto limpiado');
}

// ---------- Print ----------
function preparePrint() {
  const apellido = document.getElementById('apellido').value.trim();
  const nombre = document.getElementById('nombre').value.trim();
  const fechaNac = document.getElementById('fechaNac').value;
  const dni = document.getElementById('dni').value.trim();
  const celular = document.getElementById('celular').value.trim();

  let fechaFmt = '';
  if (fechaNac) {
    const [y, m, d] = fechaNac.split('-');
    fechaFmt = `${d}/${m}/${y}`;
  }

  const patient = document.getElementById('printPatient');
  patient.replaceChildren();
  [
    ['Apellido', apellido], ['Nombre', nombre],
    ['Fecha de nacimiento', fechaFmt], ['DNI', dni], ['Celular', celular]
  ].forEach(([label, value]) => {
    const line = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    line.append(strong, document.createTextNode(value || '—'));
    patient.appendChild(line);
  });

  const rawTotal = parseMoney(document.getElementById('totalACobrar').value);
  const totalFinal = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : calcTotal();
  document.getElementById('printTotal').textContent = `Total: ${formatMoney(totalFinal)}`;

  window.print();
}

// ---------- Admin ----------
function openAdmin() {
  document.getElementById('adminModal').classList.add('visible');
  document.getElementById('adminLogin').style.display = 'block';
  document.getElementById('adminPanel').style.display = 'none';
  document.getElementById('adminFooter').style.display = 'none';
  document.getElementById('adminPass').value = '';
}

function closeAdmin() {
  document.getElementById('adminModal').classList.remove('visible');
}

function checkAdminPass() {
  const pass = document.getElementById('adminPass').value;
  const stored = localStorage.getItem(STORAGE_KEYS.adminPass) || DEFAULT_ADMIN_PASS;
  if (pass === stored) {
    document.getElementById('adminLogin').style.display = 'none';
    document.getElementById('adminPanel').style.display = 'block';
    document.getElementById('adminFooter').style.display = 'flex';
    adminDraft = new Map(practicesDB.map(p => [p.code, { name: p.name, ub: p.ub }]));
    renderAdminList('');
  } else {
    showToast('Contraseña incorrecta', 'error');
  }
}

function renderAdminList(query) {
  const list = document.getElementById('adminList');
  query = normalizeText(query).trim();
  let items = practicesDB;
  if (query) {
    items = practicesDB.filter(p => p.code.includes(query) || normalizeText(p.name).includes(query));
  }
  items = items.slice(0, 50);
  list.replaceChildren();

  items.forEach(p => {
    const draft = adminDraft.get(p.code) || { name: p.name, ub: p.ub };
    const row = document.createElement('div');
    row.className = 'admin-item';
    row.dataset.code = p.code;
    const code = document.createElement('span');
    code.className = 'suggestion-code';
    code.textContent = p.code;
    const name = document.createElement('input');
    name.type = 'text'; name.className = 'admin-name'; name.value = draft.name;
    name.dataset.code = p.code; name.setAttribute('aria-label', `Nombre de ${p.code}`);
    const ub = document.createElement('input');
    ub.type = 'text'; ub.className = 'admin-ub'; ub.value = formatUBNumber(draft.ub);
    ub.dataset.code = p.code; ub.inputMode = 'decimal'; ub.setAttribute('aria-label', `UB de ${p.code}`);
    const label = document.createElement('span'); label.textContent = 'UB';
    row.append(code, name, ub, label);
    list.appendChild(row);
  });
}

function saveAdminChanges() {
  const overrides = JSON.parse(localStorage.getItem(STORAGE_KEYS.overrides) || '{}');
  for (const [code, draft] of adminDraft.entries()) {
    const newName = String(draft.name || '').trim();
    const newUb = Number(draft.ub);
    if (!newName || !Number.isFinite(newUb) || newUb < 0) {
      showToast(`Revisá el nombre y la UB del código ${code}`, 'error');
      return;
    }
    const original = practicesDB.find(p => p.code === code);
    if (!original) continue;
    if (newName !== original.name || newUb !== original.ub) {
      overrides[code] = { name: newName, ub: newUb };
      original.name = newName;
      original.ub = newUb;
    }
  }
  try {
    localStorage.setItem(STORAGE_KEYS.overrides, JSON.stringify(overrides));
  } catch (error) {
    showToast('No se pudieron guardar los cambios: almacenamiento lleno', 'error');
    return;
  }
  budgetItems.forEach(item => {
    const p = getPracticeByCode(item.code);
    if (p) item.name = p.name;
  });
  adminDraft.clear();
  renderBudget();
  showToast('Cambios guardados');
  closeAdmin();
}

function exportDB() {
  const overrides = JSON.parse(localStorage.getItem(STORAGE_KEYS.overrides) || '{}');
  const data = {
    exportedAt: new Date().toISOString(),
    overrides,
    practices: practicesDB
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nbu-base-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Base exportada');
}

function importDB(e) {
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    showToast('El archivo supera el límite de 2 MB', 'error');
    e.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = async (ev) => {
    try {
      const data = JSON.parse(ev.target.result);
      const incoming = data && data.overrides;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new Error('Formato inválido');
      for (const [code, item] of Object.entries(incoming)) {
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(code) || !item || typeof item.name !== 'string' || !item.name.trim() ||
            !Number.isFinite(Number(item.ub)) || Number(item.ub) < 0) throw new Error('Hay registros inválidos');
      }
      localStorage.setItem(STORAGE_KEYS.overrides, JSON.stringify(incoming));
      await loadPractices();
      adminDraft = new Map(practicesDB.map(p => [p.code, { name: p.name, ub: p.ub }]));
      renderAdminList(document.getElementById('adminSearch').value);
      renderBudget();
      showToast('Base importada correctamente');
    } catch (err) {
      showToast(err.message === 'Hay registros inválidos' ? err.message : 'Archivo inválido o incompatible', 'error');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
}

// ---------- Appearance ----------
function applyTheme(theme) {
  const selectedTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = selectedTheme;
  const themeButton = document.getElementById('btnToggleTheme');
  if (themeButton) {
    themeButton.textContent = selectedTheme === 'dark' ? '☀ Activar tema claro' : '☾ Activar tema oscuro';
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', selectedTheme === 'dark' ? '#0f172a' : '#f8fafc');
}

function toggleSettingsMenu(forceClose = false) {
  const menu = document.getElementById('settingsMenu');
  const trigger = document.getElementById('btnAdmin');
  const shouldOpen = forceClose ? false : menu.hidden;
  menu.hidden = !shouldOpen;
  trigger.setAttribute('aria-expanded', String(shouldOpen));
}

// ---------- Init ----------
async function init() {
  applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'light');
  await loadPractices();
  loadUBValues();
  loadLogo();
  initBudget();

  // UB inputs
  ['ubInterno', 'ubDerivacion'].forEach(id => {
    const input = document.getElementById(id);
    input.addEventListener('change', () => {
      const value = parseMoney(input.value);
      if (!Number.isFinite(value) || value < 0) {
        showToast('Ingresá un valor UB válido (cero o mayor)', 'error');
        input.value = localStorage.getItem(id === 'ubInterno' ? STORAGE_KEYS.ubInterno : STORAGE_KEYS.ubDerivacion) || '';
        return;
      }
      input.value = formatUBNumber(value);
      saveUBValues();
      renderBudget(false);
    });
    input.addEventListener('blur', () => {
      const value = parseMoney(input.value);
      if (Number.isFinite(value) && value >= 0) {
        input.value = formatUBNumber(value);
        saveUBValues();
      }
    });
  });

  document.getElementById('logoInput').addEventListener('change', handleLogoUpload);
  document.getElementById('btnRemoveLogo').addEventListener('click', removeLogo);

  // Code search (immediate single candidate + Enter to add)
  const codeInput = document.getElementById('codeSearchInput');
  codeInput.addEventListener('input', (e) => {
    handleCodeSearch(e.target.value);
  });
  codeInput.addEventListener('focus', (e) => {
    if (e.target.value.trim()) handleCodeSearch(e.target.value);
  });
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!codeCandidate && e.target.value.trim()) {
        handleCodeSearch(e.target.value);
      }
      if (codeCandidate) {
        addPractice(codeCandidate, codeInput);
      }
    }
  });

  // Name search (list + arrow keys + Enter or click)
  const nameInput = document.getElementById('nameSearchInput');
  nameInput.addEventListener('input', (e) => {
    clearTimeout(nameSearchTimeout);
    nameSearchTimeout = setTimeout(() => handleNameSearch(e.target.value), 120);
  });
  nameInput.addEventListener('focus', (e) => {
    if (e.target.value.trim()) handleNameSearch(e.target.value);
  });
  nameInput.addEventListener('keydown', (e) => {
    if (!nameMatches.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      nameActiveIndex = (nameActiveIndex + 1) % nameMatches.length;
      updateNameActiveHighlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      nameActiveIndex = (nameActiveIndex - 1 + nameMatches.length) % nameMatches.length;
      updateNameActiveHighlight();
    } else if (e.key === 'Enter' && nameActiveIndex >= 0) {
      e.preventDefault();
      const chosen = nameMatches[nameActiveIndex];
      if (chosen) addPractice(chosen, nameInput);
    }
  });

  // Close suggestions on outside click
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrapper')) {
      document.getElementById('codeSuggestions').classList.remove('visible');
      document.getElementById('nameSuggestions').classList.remove('visible');
    }
  });

  document.getElementById('btnLimpiar').addEventListener('click', clearBudget);
  document.getElementById('btnImprimir').addEventListener('click', preparePrint);

  document.getElementById('totalACobrar').addEventListener('input', (e) => {
    e.target.dataset.touched = '1';
  });
  document.getElementById('totalACobrar').addEventListener('blur', (e) => {
    const value = parseMoney(e.target.value);
    if (!Number.isFinite(value) || value < 0) {
      showToast('Ingresá un importe válido (cero o mayor)', 'error');
      e.target.value = formatNumberAR(applyCobertura(calcTotal()));
      delete e.target.dataset.touched;
    } else {
      e.target.value = formatNumberAR(value);
    }
  });

  // Cobertura de obra social
  document.querySelectorAll('input[name="coberturaMode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      updateCoberturaLabel();
      const totalInput = document.getElementById('totalACobrar');
      delete totalInput.dataset.touched;
      renderBudget(false);
    });
  });
  const coberturaValor = document.getElementById('coberturaValor');
  coberturaValor.addEventListener('input', () => {
    const totalInput = document.getElementById('totalACobrar');
    delete totalInput.dataset.touched;
    renderBudget(false);
  });
  coberturaValor.addEventListener('change', () => {
    const mode = getCoberturaMode();
    const raw = coberturaValor.value;
    if (mode === 'pct') {
      const pct = parseUB(raw);
      if (!Number.isFinite(pct) || pct < 0) {
        showToast('Ingresá un porcentaje válido (cero o mayor)', 'error');
        coberturaValor.value = '0';
      } else {
        coberturaValor.value = formatUBNumber(Math.min(pct, 100));
      }
    } else {
      const monto = parseMoney(raw);
      if (!Number.isFinite(monto) || monto < 0) {
        showToast('Ingresá un monto válido (cero o mayor)', 'error');
        coberturaValor.value = '0';
      } else {
        coberturaValor.value = formatNumberAR(monto);
      }
    }
    const totalInput = document.getElementById('totalACobrar');
    delete totalInput.dataset.touched;
    renderBudget(false);
  });
  updateCoberturaLabel();

  // Settings menu, theme and administration
  document.getElementById('btnAdmin').addEventListener('click', () => toggleSettingsMenu());
  document.getElementById('btnToggleTheme').addEventListener('click', () => {
    const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    applyTheme(nextTheme);
    toggleSettingsMenu(true);
  });
  document.getElementById('btnOpenAdmin').addEventListener('click', () => {
    toggleSettingsMenu(true);
    openAdmin();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.settings-wrap')) toggleSettingsMenu(true);
  });
  document.getElementById('btnCloseAdmin').addEventListener('click', closeAdmin);
  document.getElementById('btnAdminLogin').addEventListener('click', checkAdminPass);
  document.getElementById('adminPass').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') checkAdminPass();
  });
  document.getElementById('adminList').addEventListener('input', (e) => {
    const row = e.target.closest('.admin-item');
    if (!row) return;
    const code = row.dataset.code;
    const draft = adminDraft.get(code) || {};
    if (e.target.classList.contains('admin-name')) draft.name = e.target.value;
    if (e.target.classList.contains('admin-ub')) {
      const parsed = parseUB(e.target.value);
      draft.ub = Number.isFinite(parsed) ? parsed : NaN;
    }
    adminDraft.set(code, draft);
  });
  document.getElementById('adminSearch').addEventListener('input', (e) => {
    renderAdminList(e.target.value);
  });
  document.getElementById('btnSaveAdmin').addEventListener('click', saveAdminChanges);
  document.getElementById('btnExportDB').addEventListener('click', exportDB);
  document.getElementById('importDB').addEventListener('change', importDB);

  // Close modal on overlay click
  document.getElementById('adminModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeAdmin();
  });

  // Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(console.error);
  }
}

init();
