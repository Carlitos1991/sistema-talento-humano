/**
 * SIGETH - Núcleo JavaScript Modular
 * Prohibido incluir lógica de módulos específicos o URL quemadas.
 */
import {TableManager, refreshCurrentTable, initTables} from './table-manager.js';

export {TableManager, refreshCurrentTable, initTables};

// ─── 1. SEGURIDAD & CSRF ─────────────────────────────────────────────────────
export function getCSRF() {
    const input = document.querySelector('[name=csrfmiddlewaretoken]');
    if (input?.value) return input.value;

    const cookie = document.cookie
        .split(';')
        .map(c => c.trim())
        .find(c => c.startsWith('csrftoken='));

    return cookie ? decodeURIComponent(cookie.substring(10)) : '';
}

// ─── 2. CLIENTE HTTP ESTÁNDAR (FETCH + CSRF + SESIÓN) ───────────────────────
export async function apiFetch(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = new Headers(options.headers || {});
    headers.set('X-Requested-With', 'XMLHttpRequest');

    if (!['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method)) {
        headers.set('X-CSRFToken', getCSRF());
    }

    const response = await fetch(url, {...options, method, headers});

    if (response.status === 401 || response.redirected) {
        const loginUrl = document.body.dataset.loginUrl || '/';
        await Swal.fire({
            icon: 'warning',
            title: 'Sesión expirada',
            text: 'Su sesión ha caducado o se inició en otro dispositivo.',
            confirmButtonText: 'Ir al inicio de sesión',
            allowOutsideClick: false
        });
        window.location.href = loginUrl;
        throw new Error('SESSION_EXPIRED');
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
        const data = await response.json();
        if (data.session_expired) {
            window.location.href = data.login_url || document.body.dataset.loginUrl || '/';
            throw new Error('SESSION_EXPIRED');
        }
        return {ok: response.ok, status: response.status, type: 'json', data};
    }

    const html = await response.text();
    return {ok: response.ok, status: response.status, type: 'html', html};
}

// ─── 3. NOTIFICACIONES & ALERTAS ─────────────────────────────────────────────
export function showToast(message, type = 'success') {
    document.querySelector('[data-role="toast-item"]')?.remove();

    const icons = {
        success: 'fa-check-circle',
        error: 'fa-circle-exclamation',
        warning: 'fa-triangle-exclamation',
        info: 'fa-circle-info'
    };

    const template = document.getElementById('sigeth-toast-template');
    if (!template) return;

    const fragment = template.content.cloneNode(true);
    const toast = fragment.querySelector('[data-role="toast-item"]');
    const icon = fragment.querySelector('[data-role="toast-icon"]');
    const text = fragment.querySelector('[data-role="toast-message"]');

    toast.classList.add(`custom-toast-${type}`);
    if (icon) icon.classList.add(icons[type] || icons.success);
    if (text) text.textContent = message;

    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 320);
    }, 2800);
}

export async function confirmAction({
                                        title,
                                        text = '',
                                        icon = 'question',
                                        confirmText = 'Sí, continuar',
                                        cancelText = 'Cancelar',
                                        danger = false
                                    }) {
    const result = await Swal.fire({
        title,
        text,
        icon,
        showCancelButton: true,
        confirmButtonText: confirmText,
        cancelButtonText: cancelText,
        customClass: {
            confirmButton: `swal2-confirm ${danger ? 'btn-swal-danger' : 'btn-swal-success'}`,
            cancelButton: 'swal2-cancel btn-swal-cancel'
        }
    });
    return result.isConfirmed;
}

function configureSweetAlertDefaults() {
    if (typeof window.Swal === 'undefined') return;
    const nativeFire = window.Swal.fire.bind(window.Swal);

    window.Swal.fire = function (...args) {
        const opts = (args.length === 1 && typeof args[0] === 'object' && args[0] !== null)
            ? {...args[0]}
            : {title: args[0] || '', text: args[1] || '', icon: args[2]};

        opts.scrollbarPadding = false;
        opts.heightAuto = false;
        opts.buttonsStyling = false;

        if (opts.timer && Number(opts.timer) > 0) {
            opts.showConfirmButton = false;
            opts.showCancelButton = false;
            opts.showCloseButton = false;
        } else if (opts.showCancelButton !== true) {
            opts.showCancelButton = false;
        }

        return nativeFire(opts);
    };
}

// ─── 4. INICIALIZACIÓN SCOPED DE WIDGETS (SELECT2) ───────────────────────────
export function initWidgets(container = document) {
    initAvatarFallbacks(container);
    if (!window.$ || !window.$.fn?.select2) return;

    const modalParent = container !== document
        ? (container.closest?.('.modal-overlay')
            || (container.id === 'modal-root' ? container.querySelector?.('.modal-overlay') : null))
        : null;

    const selector = modalParent ? 'select' : 'select[data-select2]';

    container.querySelectorAll(selector).forEach((selectEl) => {
        const $select = window.$(selectEl);
        if ($select.hasClass('select2-hidden-accessible')) return;

        const ajaxUrl = selectEl.dataset.ajaxUrl;
        const options = {
            width: '100%',
            placeholder: selectEl.dataset.placeholder || 'Seleccione...',
            allowClear: selectEl.dataset.allowClear === 'true',
            minimumResultsForSearch: selectEl.dataset.noSearch === 'true' ? Infinity : 0,
            language: {
                inputTooShort: (args) => {
                    const remaining = args.minimum - args.input.length;
                    return `Por favor, introduzca ${remaining} o más caracteres`;
                },
                searching: () => 'Buscando...',
                noResults: () => 'No se encontraron resultados',
                errorLoading: () => 'No se pudieron cargar los resultados',
                loadingMore: () => 'Cargando más resultados...',
                removeAllItems: () => 'Eliminar todos los elementos'
            }
        };

        const selectModalParent = selectEl.closest('.modal-overlay');
        if (selectModalParent) {
            options.dropdownParent = window.$(selectModalParent);
        }

        if (ajaxUrl) {
            options.minimumInputLength = Number(selectEl.dataset.minInput || selectEl.dataset.minimumInputLength || 0);
            options.ajax = {
                url: ajaxUrl,
                dataType: 'json',
                delay: 250,
                data: params => ({q: params.term || '', page: params.page || 1}),
                processResults: data => ({
                    results: data.results || [],
                    pagination: data.pagination || {more: false}
                }),
                cache: true
            };
        }
        if (typeof selectEl.dataset.select2 !== 'undefined') {
            selectEl.removeAttribute('data-select2');
            $select.removeData('select2');
        }

        $select.select2(options);
    });
}

// ─── 5. GESTOR DE MODALES (ESTÁTICOS Y AJAX) ─────────────────────────────────
let savedScrollY = 0;
let savedContainerScrollTop = 0;

function lockBackgroundScroll() {
    savedScrollY = window.scrollY;
    const contentArea = document.querySelector('.content-area');
    savedContainerScrollTop = contentArea ? contentArea.scrollTop : 0;
    document.documentElement.classList.add('no-scroll');
    document.body.classList.add('no-scroll');
}

function unlockBackgroundScroll() {
    document.documentElement.classList.remove('no-scroll');
    document.body.classList.remove('no-scroll');
    const contentArea = document.querySelector('.content-area');
    if (contentArea) {
        contentArea.scrollTop = savedContainerScrollTop;
    }
    window.scrollTo(0, savedScrollY);
}

export function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;

    lockBackgroundScroll();
    modal.classList.remove('hidden');
    initWidgets(modal);
    initTables(modal);
}

export async function openAjaxModal(url, onLoaded = null) {
    console.trace('openAjaxModal');
    let html = '';
    try {
        const res = await apiFetch(url);
        if (!res.ok) throw new Error(`HTTP_ERROR_${res.status}`);
        html = res.type === 'json' ? res.data.html : res.html;
    } catch (err) {
        if (err.message === 'SESSION_EXPIRED') return;
        console.error('Error cargando modal AJAX:', url, err);
        Swal.fire({icon: 'error', title: 'Error', text: 'No se pudo cargar la ventana.'});
        return;
    }

    const root = document.getElementById('modal-root');
    if (!root) return;

    root.innerHTML = html;
    const modal = root.querySelector('.modal-overlay');
    if (modal) {
        modal.classList.remove('hidden');
        lockBackgroundScroll();
        initWidgets(modal);
        initTables(modal);
    }

    try {
        if (typeof onLoaded === 'function') onLoaded(root);
    } catch (err) {
        console.error('Error inicializando modal AJAX:', url, err);
    }
}

export function closeModal(modalId = null) {
    const destroySelect2 = (scope) => {
        if (!window.$ || !window.$.fn?.select2) return;
        window.$(scope).find('select.select2-hidden-accessible').each(function () {
            window.$(this).select2('close').select2('destroy');
        });
    };

    if (modalId) {
        const modal = document.getElementById(modalId);
        if (modal) {
            destroySelect2(modal);
            modal.classList.add('hidden');
        }
    }

    const root = document.getElementById('modal-root');
    if (root) {
        destroySelect2(root);
        root.innerHTML = '';
    }

    unlockBackgroundScroll();
}

// ─── 6. OPERACIONES AJAX CRUD GENÉRICAS ──────────────────────────────────────
export async function submitAjaxForm(formOrEvent, onSuccess = null) {
    const form = formOrEvent?.target ? formOrEvent.target : formOrEvent;
    if (formOrEvent?.preventDefault) formOrEvent.preventDefault();
    if (!form) return;

    form.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
    form.querySelectorAll('.invalid-feedback').forEach(el => {
        el.textContent = '';
        el.classList.add('hidden');
    });

    try {
        const res = await apiFetch(form.action, {
            method: 'POST',
            body: new FormData(form)
        });

        if (res.type === 'html') {
            const root = document.getElementById('modal-root');
            if (root && root.innerHTML !== '') {
                root.innerHTML = res.html;
                const modal = root.querySelector('.modal-overlay');
                if (modal) modal.classList.remove('hidden');
                initWidgets(root);
                initTables(root);
            }
            Swal.fire({icon: 'warning', title: 'Atención', text: 'Corrija los errores en el formulario.'});
            return;
        }

        const data = res.data;
        if (res.ok && (data.ok || data.success || data.status === 'success')) {
            closeModal();
            showToast(data.message || 'Operación realizada correctamente.', 'success');
            if (typeof onSuccess === 'function') {
                onSuccess(data);
            } else {
                refreshCurrentTable();
            }
            return;
        }

        renderFormErrors(form, data);
    } catch (err) {
        if (err.message === 'SESSION_EXPIRED') return;
        Swal.fire({icon: 'error', title: 'Error', text: 'Problema de comunicación con el servidor.'});
    }
}

export async function toggleStatusAjax(url, itemName, currentStatus, onSuccess = null) {
    const actionText = currentStatus ? 'desactivar' : 'activar';
    const confirmed = await confirmAction({
        title: `¿Desea ${actionText} ${itemName}?`,
        confirmText: `Sí, ${actionText}`,
        danger: Boolean(currentStatus)
    });
    if (!confirmed) return;

    try {
        const res = await apiFetch(url, {method: 'POST'});
        const data = res.data || {};
        if (res.ok && (data.ok || data.success)) {
            showToast(data.message || 'Estado actualizado correctamente.', 'success');
            if (typeof onSuccess === 'function') onSuccess(data);
            else refreshCurrentTable();
        } else {
            Swal.fire({icon: 'warning', title: 'Atención', text: data.message || 'No se pudo cambiar el estado.'});
        }
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            Swal.fire({icon: 'error', title: 'Error', text: 'Problema de comunicación con el servidor.'});
        }
    }
}

export async function deleteRecordAjax(url, itemName, onSuccess = null) {
    const confirmed = await confirmAction({
        title: `¿Eliminar ${itemName}?`,
        text: 'Esta acción no se puede deshacer.',
        icon: 'warning',
        confirmText: 'Sí, eliminar',
        danger: true
    });
    if (!confirmed) return;

    try {
        const res = await apiFetch(url, {method: 'POST'});
        const data = res.data || {};
        if (res.ok && (data.ok || data.success)) {
            showToast(data.message || 'Registro eliminado.', 'success');
            if (typeof onSuccess === 'function') onSuccess(data);
            else refreshCurrentTable();
        } else {
            Swal.fire({icon: 'error', title: 'Error', text: data.message || 'No se pudo eliminar el registro.'});
        }
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            Swal.fire({icon: 'error', title: 'Error', text: 'Error de comunicación con el servidor.'});
        }
    }
}

function renderFormErrors(form, data) {
    let hasFieldErrors = false;
    let firstInvalidInput = null;
    const generalErrors = [];

    let errors = data?.errors;
    if (typeof errors === 'string') {
        try {
            errors = JSON.parse(errors);
        } catch (_) {
            errors = null;
        }
    }

    if (errors && typeof errors === 'object') {
        Object.entries(errors).forEach(([field, rawMsg]) => {
            const firstItem = Array.isArray(rawMsg) ? rawMsg[0] : rawMsg;
            const msg = (firstItem && typeof firstItem === 'object')
                ? (firstItem.message || JSON.stringify(firstItem))
                : String(firstItem);

            if (field === '__all__' || field === 'non_field_errors') {
                generalErrors.push(msg);
                return;
            }

            const input = form.querySelector(`[name="${field}"]`);

            if (input && input.type !== 'hidden') {
                hasFieldErrors = true;
                if (!firstInvalidInput) firstInvalidInput = input;

                input.classList.add('is-invalid');
                const container = input.closest('.form-group') || input.parentElement;
                let feedback = container?.querySelector('.invalid-feedback');
                if (!feedback && container) {
                    feedback = document.createElement('div');
                    feedback.className = 'invalid-feedback';
                    container.appendChild(feedback);
                }
                if (feedback) {
                    feedback.textContent = msg;
                    feedback.classList.remove('hidden');
                }
            }
        });
    }

    if (firstInvalidInput) {
        firstInvalidInput.focus();
    }

    if (!hasFieldErrors) {
        Swal.fire({
            icon: 'warning',
            title: 'Atención',
            text: generalErrors[0] || data?.message || 'Existen errores en el formulario.',
            confirmButtonText: 'Entendido'
        });
    }
}

// ─── 7. UTILIDADES UI TRANSVERSALES ──────────────────────────────────────────
function applyAvatarFallback(img) {
    if (!img) return;
    const wrapper = img.parentElement;
    const fallback = wrapper
        ? wrapper.querySelector('[data-role="avatar-fallback"], [data-role="boss-avatar-fallback"]')
        : null;
    img.classList.add('hidden');
    if (fallback) fallback.classList.remove('hidden');
}

export function initAvatarFallbacks(container = document) {
    container.querySelectorAll('img[data-role="avatar"], img[data-role="boss-avatar"]').forEach((img) => {
        if (img.complete && img.naturalWidth === 0) applyAvatarFallback(img);
    });
}

export function handleModalPhotoPreview(input) {
    if (!input.files?.[0]) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const img = document.getElementById('photo-preview-img');
        const placeholder = document.getElementById('photo-placeholder');
        if (img) {
            img.src = e.target.result;
            img.classList.remove('hidden');
        }
        if (placeholder) placeholder.classList.add('hidden');
    };
    reader.readAsDataURL(input.files[0]);
}

export function syncToggleView(checkbox, targetContentId) {
    const target = document.getElementById(targetContentId);
    const header = checkbox.closest('.toggle-header');
    const labelText = checkbox.parentElement?.querySelector('.switch-text');

    if (checkbox.checked) {
        target?.classList.remove('hidden');
        header?.classList.add('active-header');
        if (labelText) labelText.textContent = 'Sí';
    } else {
        target?.classList.add('hidden');
        header?.classList.remove('active-header');
        if (labelText) labelText.textContent = 'No';
    }
}

export function toggleAccordionSection(targetContentId) {
    const target = document.getElementById(targetContentId);
    if (!target) return;
    const checkbox = target.previousElementSibling?.querySelector('.switch-input');
    if (checkbox) {
        checkbox.checked = !checkbox.checked;
        syncToggleView(checkbox, targetContentId);
    }
}

export async function handleLocationCascade(selectElement, targetSelectId) {
    const parentId = selectElement.value;
    const targetSelect = window.$(`#${targetSelectId}`);
    const baseUrl = selectElement.dataset.locationsUrl;
    if (!baseUrl) return;

    targetSelect.empty().append('<option value="">Cargando...</option>').trigger('change');

    if (!parentId) {
        targetSelect.empty().append('<option value="">-- Seleccione --</option>').trigger('change');
        return;
    }

    try {
        const res = await apiFetch(`${baseUrl}?parent_id=${parentId}`);
        targetSelect.empty().append('<option value="">-- Seleccione --</option>');
        const items = res.data?.data || res.data || [];
        if (Array.isArray(items)) {
            items.forEach(item => targetSelect.append(new Option(item.name, item.id)));
        }
        targetSelect.trigger('change');
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            console.error('Error cargando ubicaciones:', err);
            targetSelect.empty().append('<option value="">-- Error al cargar --</option>').trigger('change');
        }
    }
}

// ─── 8. INICIALIZACIÓN GLOBAL & DELEGACIÓN DE EVENTOS ────────────────────────
document.addEventListener('error', (event) => {
    const target = event.target;
    if (target instanceof HTMLImageElement && (target.dataset.role === 'avatar' || target.dataset.role === 'boss-avatar')) {
        applyAvatarFallback(target);
    }
}, true);

function processDjangoMessages() {
    const island = document.getElementById('django-messages');
    if (!island) return;
    try {
        const messages = JSON.parse(island.textContent);
        messages.forEach(m => {
            const type = m.tag.includes('error') ? 'error'
                : m.tag.includes('warning') ? 'warning'
                    : m.tag.includes('info') ? 'info' : 'success';
            showToast(m.text, type);
        });
    } catch (_) { /* Ignorar JSON vacío */
    }
}

function syncGlobalModalScrollLock() {
    const hasVisibleModal = Boolean(document.querySelector('.modal-overlay:not(.hidden)'));
    if (hasVisibleModal) {
        if (!document.body.classList.contains('no-scroll')) {
            lockBackgroundScroll();
        }
    } else if (document.body.classList.contains('no-scroll')) {
        unlockBackgroundScroll();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    configureSweetAlertDefaults();
    initWidgets(document);
    initTables(document);
    processDjangoMessages();
    syncGlobalModalScrollLock();

    const modalObserver = new MutationObserver(() => syncGlobalModalScrollLock());
    modalObserver.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class']
    });
});

document.addEventListener('change', (e) => {
    const el = e.target;
    if (el?.type === 'checkbox' && (el.id?.toLowerCase().includes('inactive') || el.name?.toLowerCase().includes('inactive'))) {
        const url = new URL(window.location.href);
        url.searchParams.set('show_inactive', el.checked);
        if (url.searchParams.has('page')) url.searchParams.set('page', 1);
        refreshCurrentTable({show_inactive: el.checked});
    }
});

document.addEventListener('click', (event) => {
    const userTrigger = document.getElementById('user-dropdown-trigger');
    const userMenu = document.getElementById('user-dropdown-menu');
    const userContainer = document.getElementById('user-dropdown-container');

    if (userTrigger && userMenu) {
        if (userTrigger.contains(event.target)) {
            event.preventDefault();
            userMenu.classList.toggle('hidden');
            return;
        }
        if (userContainer && !userContainer.contains(event.target)) {
            userMenu.classList.add('hidden');
        }
    }

    const staticModalTrigger = event.target.closest('[data-open-modal]');
    if (staticModalTrigger) {
        event.preventDefault();
        userMenu?.classList.add('hidden');
        openModal(staticModalTrigger.dataset.openModal);
        return;
    }

    const closeBtn = event.target.closest('[data-action="close-modal"], [data-close-modal], [data-modal-close]');
    if (closeBtn && !closeBtn.classList.contains('modal-overlay')) {
        event.preventDefault();
        closeModal(closeBtn.dataset.target || null);
        return;
    }

    const modalTrigger = event.target.closest('[data-modal-url]');
    if (modalTrigger && !event.defaultPrevented && !modalTrigger.dataset.customModal) {
        event.preventDefault();
        const initName = modalTrigger.dataset.modalInit;
        const initFn = initName && typeof window[initName] === 'function' ? window[initName] : null;
        openAjaxModal(modalTrigger.dataset.modalUrl, initFn);
    }
});

document.addEventListener('submit', (event) => {
    const form = event.target.closest('form[data-ajax-form="true"]');
    if (!form || event.defaultPrevented) return;
    void submitAjaxForm(event);
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        document.getElementById('user-dropdown-menu')?.classList.add('hidden');
    }
});

// ─── 9. PUENTE TEMPORAL PARA PLANTILLAS LEGACY (Eliminar al migrar vistas) ───
window.App = window.App || {};
window.App.Security = {getCSRF};
window.App.Toast = {showToast};
window.App.Modal = {openModal, openAjaxModal, closeModal, closeAjaxModal: closeModal};
window.App.Ajax = {submitAjaxForm, toggleStatusAjax, deleteRecordAjax, refreshCurrentTable};
window.App.UI = {handleModalPhotoPreview, syncToggleView, toggleAccordionSection, handleLocationCascade};

window.TableManager = TableManager;
window.getCSRF = getCSRF;
window.showToast = showToast;
window.openModal = openModal;
window.openAjaxModal = openAjaxModal;
window.closeModal = closeModal;
window.closeAjaxModal = closeModal;
window.submitAjaxForm = submitAjaxForm;
window.toggleStatusAjax = toggleStatusAjax;
window.deleteRecordAjax = deleteRecordAjax;
window.refreshCurrentTable = refreshCurrentTable;
window.handleModalPhotoPreview = handleModalPhotoPreview;
window.syncToggleView = syncToggleView;
window.toggleAccordionSection = toggleAccordionSection;
window.handleLocationCascade = handleLocationCascade;