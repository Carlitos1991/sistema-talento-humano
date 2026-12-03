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

export function applyInstitutionTheme({primary, secondary, sidebar, watermark}) {
    const root = document.documentElement;
    const resolvedPrimary = primary || DEFAULT_THEME.primary;
    const resolvedSecondary = secondary || DEFAULT_THEME.secondary;
    const resolvedSidebar = sidebar || DEFAULT_THEME.sidebar;

    root.style.setProperty('--primary-color', resolvedPrimary);
    root.style.setProperty('--color-primary', resolvedPrimary);
    root.style.setProperty('--primary-rgb', hexToRgbTuple(resolvedPrimary));

    root.style.setProperty('--secondary-color', resolvedSecondary);
    root.style.setProperty('--color-secondary', resolvedSecondary);
    root.style.setProperty('--secondary-rgb', hexToRgbTuple(resolvedSecondary));

    root.style.setProperty('--sidebar-bg', resolvedSidebar);
    root.style.setProperty('--sidebar-bg-color', resolvedSidebar);

    if (watermark) {
        root.style.setProperty('--bg-pattern-url', `url("${watermark}")`);
    }
}

function bindLiveColorPreview(inputId, labelId, swatchId, themeKey, currentTheme) {
    const inputEl = document.getElementById(inputId);
    const labelEl = document.getElementById(labelId);
    const swatchEl = document.getElementById(swatchId);

    if (!inputEl) {
        return;
    }

    inputEl.addEventListener('input', () => {
        const value = inputEl.value.toUpperCase();
        currentTheme[themeKey] = value;

        if (labelEl) {
            labelEl.textContent = value;
        }
        if (swatchEl) {
            swatchEl.style.setProperty('--swatch-color', value);
        }
        applyInstitutionTheme(currentTheme);
    });
}

function initThemeLoader() {
    const body = document.body;
    if (!body) {
        return;
    }

    const currentTheme = {
        primary: body.dataset.themePrimary || DEFAULT_THEME.primary,
        secondary: body.dataset.themeSecondary || DEFAULT_THEME.secondary,
        sidebar: body.dataset.themeSidebar || DEFAULT_THEME.sidebar,
        watermark: body.dataset.themeWatermark || '',
    };

    applyInstitutionTheme(currentTheme);

    bindLiveColorPreview('id_primary_color', 'hexLabelPrimary', 'swatchPreviewPrimary', 'primary', currentTheme);
    bindLiveColorPreview('id_secondary_color', 'hexLabelSecondary', 'swatchPreviewSecondary', 'secondary', currentTheme);
    bindLiveColorPreview('id_sidebar_bg_color', 'hexLabelSidebar', 'swatchPreviewSidebar', 'sidebar', currentTheme);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initThemeLoader);
} else {
    initThemeLoader();
}