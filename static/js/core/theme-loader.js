/**
 * Motor de Tema Visual Dinámico SIGETH
 * Sincroniza la paleta institucional desde data-attributes hacia variables CSS (:root)
 * y actualiza la vista previa en tiempo real en el formulario de configuración.
 */

const DEFAULT_THEME = {
    primary: '#0F2C59',
    secondary: '#1E4E8C',
    sidebar: '#0B1F3F',
};

function hexToRgbTuple(hex) {
    const clean = (hex || '').replace('#', '').trim();
    if (!/^[0-9A-Fa-f]{6}$/.test(clean)) {
        return '15, 44, 89';
    }
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    return `${r}, ${g}, ${b}`;
}

export function getContrastTextColor(hex) {
    const clean = (hex || '').replace('#', '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#FFFFFF';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62 ? '#0F172A' : '#FFFFFF';
}

export function hexToCmyk(hex) {
    const clean = (hex || '').replace('#', '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return {c: 0, m: 0, y: 0, k: 100};
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const k = 1 - Math.max(r, g, b);
    if (k === 1) return {c: 0, m: 0, y: 0, k: 100};
    return {
        c: Math.round(((1 - r - k) / (1 - k)) * 100),
        m: Math.round(((1 - g - k) / (1 - k)) * 100),
        y: Math.round(((1 - b - k) / (1 - k)) * 100),
        k: Math.round(k * 100),
    };
}

export function cmykToHex(c, m, y, k) {
    const clamp = (v) => Math.max(0, Math.min(100, Number(v) || 0)) / 100;
    const cc = clamp(c), mm = clamp(m), yy = clamp(y), kk = clamp(k);
    const r = Math.round(255 * (1 - cc) * (1 - kk));
    const g = Math.round(255 * (1 - mm) * (1 - kk));
    const b = Math.round(255 * (1 - yy) * (1 - kk));
    return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function applyInstitutionTheme({primary, secondary, sidebar, watermark}) {
    const root = document.documentElement;
    const resolvedPrimary = primary || DEFAULT_THEME.primary;
    const resolvedSecondary = secondary || DEFAULT_THEME.secondary;
    const resolvedSidebar = sidebar || DEFAULT_THEME.sidebar;

    root.style.setProperty('--primary-color', resolvedPrimary);
    root.style.setProperty('--color-primary', resolvedPrimary);
    root.style.setProperty('--primary-rgb', hexToRgbTuple(resolvedPrimary));
    root.style.setProperty('--on-primary', getContrastTextColor(resolvedPrimary));

    root.style.setProperty('--secondary-color', resolvedSecondary);
    root.style.setProperty('--color-secondary', resolvedSecondary);
    root.style.setProperty('--secondary-rgb', hexToRgbTuple(resolvedSecondary));
    root.style.setProperty('--on-secondary', getContrastTextColor(resolvedSecondary));

    root.style.setProperty('--sidebar-bg', resolvedSidebar);
    root.style.setProperty('--sidebar-bg-color', resolvedSidebar);
    root.style.setProperty('--on-sidebar', getContrastTextColor(resolvedSidebar));

    if (watermark) {
        root.style.setProperty('--bg-pattern-url', `url("${watermark}")`);
    }
}

function syncColorGroup(key, hex, currentTheme) {
    const normalized = hex.toUpperCase();
    const picker = document.getElementById(`id_${key}`);
    const hexInput = document.getElementById(`hexInput_${key}`);
    const cmyk = hexToCmyk(normalized);

    if (picker && picker.value.toUpperCase() !== normalized) picker.value = normalized;
    if (hexInput && hexInput.value.toUpperCase() !== normalized) hexInput.value = normalized;

    ['c', 'm', 'y', 'k'].forEach((ch) => {
        const el = document.getElementById(`cmyk_${ch}_${key}`);
        if (el) el.value = cmyk[ch];
    });

    const labelMap = {
        primary_color: 'hexLabelPrimary',
        secondary_color: 'hexLabelSecondary',
        sidebar_bg_color: 'hexLabelSidebar',
    };
    const labelEl = document.getElementById(labelMap[key]);
    if (labelEl) labelEl.textContent = normalized;

    const mapKey = key === 'primary_color' ? 'primary' : key === 'secondary_color' ? 'secondary' : 'sidebar';
    currentTheme[mapKey] = normalized;
    applyInstitutionTheme(currentTheme);
}

function initThemeLoader() {
    const body = document.body;
    if (!body) return;

    const currentTheme = {
        primary: body.dataset.themePrimary || DEFAULT_THEME.primary,
        secondary: body.dataset.themeSecondary || DEFAULT_THEME.secondary,
        sidebar: body.dataset.themeSidebar || DEFAULT_THEME.sidebar,
        watermark: body.dataset.themeWatermark || '',
    };

    applyInstitutionTheme(currentTheme);

    document.addEventListener('input', (event) => {
        const target = event.target;
        const key = target.dataset.colorTarget;

        // Soporte para inputs actuales del modal sin data-color-target
        if (!key) {
            if (target.id === 'id_primary_color') syncColorGroup('primary_color', target.value, currentTheme);
            if (target.id === 'id_secondary_color') syncColorGroup('secondary_color', target.value, currentTheme);
            if (target.id === 'id_sidebar_bg_color') syncColorGroup('sidebar_bg_color', target.value, currentTheme);
            return;
        }

        if (target.dataset.colorFormat === 'picker') {
            syncColorGroup(key, target.value, currentTheme);
        } else if (target.dataset.colorFormat === 'hex') {
            const val = target.value.trim();
            if (/^#[0-9a-fA-F]{6}$/.test(val)) {
                syncColorGroup(key, val, currentTheme);
            }
        } else if (target.dataset.colorFormat === 'cmyk') {
            const c = document.getElementById(`cmyk_c_${key}`)?.value ?? 0;
            const m = document.getElementById(`cmyk_m_${key}`)?.value ?? 0;
            const y = document.getElementById(`cmyk_y_${key}`)?.value ?? 0;
            const k = document.getElementById(`cmyk_k_${key}`)?.value ?? 0;
            syncColorGroup(key, cmykToHex(c, m, y, k), currentTheme);
        }
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initThemeLoader);
} else {
    initThemeLoader();
}