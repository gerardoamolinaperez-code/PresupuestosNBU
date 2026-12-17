// ===== Presupuesto Laboratorio NBU =====

const STORAGE_KEYS = {
  ubInterno: 'nbu_ub_interno',
  ubDerivacion: 'nbu_ub_derivacion',
  logo: 'nbu_logo',
  overrides: 'nbu_overrides',
  adminPass: 'nbu_admin_pass'
};

const DEFAULT_ADMIN_PASS = 'laboratorio';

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
    minimumFractionDigits: Number.isInteger(val) ? 0 : 1,
    maximumFractionDigits: 2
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
  const parsed = parseMoney(value);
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
