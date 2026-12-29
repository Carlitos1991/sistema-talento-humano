/**
 * SIGETH - Employee Wizard Master Controller
 * Versión: 3.4 (Control Estricto de Visibilidad de Pestañas por Administrador)
 */

document.addEventListener('DOMContentLoaded', () => {
    initWizardTabs();
    initDetailPhotoUpload();
    initActionsLocalPagination();
});

function getCookie(name) {
    let cookieValue = null;
    if (document.cookie && document.cookie !== '') {
        const cookies = document.cookie.split(';');
        for (let i = 0; i < cookies.length; i++) {
            const cookie = cookies[i].trim();
            if (cookie.substring(0, name.length + 1) === (name + '=')) {
                cookieValue = decodeURIComponent(cookie.substring(name.length + 1));
                break;
            }
        }
    }
    return cookieValue;
}

window.getCookie = getCookie;

/**
 * 1. Control de Pestañas con Aplicación de Permisos del Administrador
 */
function initWizardTabs() {
    const navContainer = document.getElementById('wizardTabsNavigation');
    const wizardRoot = document.getElementById('employeeWizardContainer');
    if (!navContainer || !wizardRoot) return;

    const personId = wizardRoot.dataset.personId;
    const isDashboard = wizardRoot.dataset.isDashboard === 'true'; // True si es el portal del empleado propio
    let lastAuditedTab = '';

    // 1. Obtener el diccionario de visibilidades configurado por el Administrador
    let visibilities = {};
    const visibilitiesScript = document.getElementById('tab-visibilities-data');
    if (visibilitiesScript) {
        try {
            visibilities = JSON.parse(visibilitiesScript.textContent || '{}');
        } catch (e) {
            console.error('Error parseando tab_visibilities:', e);
        }
    } else if (wizardRoot.dataset.tabVisibilities) {
        try {
            visibilities = JSON.parse(wizardRoot.dataset.tabVisibilities);
        } catch (e) {
            console.error('Error parseando dataset tabVisibilities:', e);
        }
    }

    // 2. Aplicar restricciones de visibilidad a los botones y paneles
    const tabButtons = navContainer.querySelectorAll('.employee-detail-button');
    let firstVisibleTabId = null;

    tabButtons.forEach(btn => {
        const tabId = btn.dataset.tabTarget;
        const miniCheck = btn.querySelector('.mini-check');

        // Determinar si está permitida (en visibilities los valores vienen como boolean o string "true"/"false")
        const isAllowed = visibilities[tabId] === true || visibilities[tabId] === 'true';

        // Actualizar el estado visual del mini-check si existe (para vista admin)
        if (miniCheck) {
            miniCheck.classList.toggle('visible', isAllowed);
            miniCheck.innerHTML = isAllowed ? '<i class="fa-solid fa-check"></i>' : '';
        }

        // SI ES EL DASHBOARD DEL EMPLEADO (o usuario sin permiso de editar):
        // Si el administrador deshabilitó la pestaña, se oculta completamente el botón
        if (isDashboard) {
            if (!isAllowed) {
                btn.style.setProperty('display', 'none', 'important');
                const pane = document.getElementById(`tab-pane-${tabId}`);
                if (pane) pane.style.setProperty('display', 'none', 'important');
            } else {
                btn.style.display = '';
                if (!firstVisibleTabId) {
                    firstVisibleTabId = tabId;
                }
            }
        } else {
            // En vista administrativa siempre se ven los botones para poder gestionarlos
            if (!firstVisibleTabId) {
                firstVisibleTabId = tabId;
            }
        }
    });

    // 3. Determinar pestaña inicial asegurando que sea una permitida
    const savedPersonId = localStorage.getItem('wizardPersonId');
    let activeTabId = firstVisibleTabId || 'personal';

    const navEntries = window.performance?.getEntriesByType?.("navigation");
    const isReload = navEntries && navEntries.length > 0 && navEntries[0].type === "reload";

    if (savedPersonId === personId && isReload) {
        const candidateTab = localStorage.getItem('wizardActiveTab');
        // Validar que la pestaña en caché esté permitida
        if (candidateTab && (!isDashboard || visibilities[candidateTab] === true || visibilities[candidateTab] === 'true')) {
            activeTabId = candidateTab;
        }
    } else {
        localStorage.setItem('wizardPersonId', personId || '');
        localStorage.setItem('wizardActiveTab', activeTabId);
    }

    // Activar pestaña inicial permitida
    if (activeTabId) {
        switchTab(activeTabId, false);
    }
    wizardRoot.classList.add('wizard-ready');
    // 4. Click delegado en los botones de pestañas
    navContainer.addEventListener('click', (e) => {
        const miniCheck = e.target.closest('.mini-check');
        if (miniCheck) {
            e.stopPropagation();
            handleTabVisibilityToggle(miniCheck);
            return;
        }

        const btn = e.target.closest('.employee-detail-button');
        if (!btn) return;

        const targetTab = btn.dataset.tabTarget;
        if (!targetTab) return;

        // Bloqueo de seguridad: no permitir activar si no está visible en el dashboard
        if (isDashboard && visibilities[targetTab] !== true && visibilities[targetTab] !== 'true') {
            return;
        }

        switchTab(targetTab, true);
    });

    function switchTab(tabId, shouldAudit = true) {
        const targetBtn = navContainer.querySelector(`[data-tab-target="${tabId}"]`);
        const targetPane = document.getElementById(`tab-pane-${tabId}`);

        if (!targetBtn || !targetPane) return;

        navContainer.querySelectorAll('.employee-detail-button').forEach(b => b.classList.remove('active'));
        targetBtn.classList.add('active');

        document.querySelectorAll('.wizard-tab-pane').forEach(p => {
            p.classList.remove('active');
        });
        targetPane.classList.add('active');

        localStorage.setItem('wizardActiveTab', tabId);

        if (shouldAudit) {
            const label = targetBtn.querySelector('.employee-detail-button-label')?.textContent?.trim() || tabId;
            if (label !== lastAuditedTab) {
                lastAuditedTab = label;
                auditTabAccess(personId, tabId, label);
            }
        }

        if (tabId === 'actions') {
            initActionsLocalPagination();
        }

        window.dispatchEvent(new Event('resize'));
    }
}

/**
 * 2. Auditoría de Pestañas
 */
function auditTabAccess(personId, tabId, tabName) {
    if (!personId) return;
    const csrf = getCookie('csrftoken') || document.querySelector('[name=csrfmiddlewaretoken]')?.value || '';

    fetch(`/employee/person/${personId}/audit/tab/`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            'X-CSRFToken': csrf
        },
        body: JSON.stringify({
            tab_id: tabId,
            tab_name: tabName
        })
    }).catch(err => console.error('Error auditoría tab:', err));
}

/**
 * 3. Mini-Check de Visibilidad (Configuración del Administrador)
 */
async function handleTabVisibilityToggle(checkElement) {
    const btn = checkElement.closest('.employee-detail-button');
    const tabName = btn.querySelector('.employee-detail-button-label')?.textContent?.trim() || 'esta pestaña';
    const isCurrentlyVisible = checkElement.classList.contains('visible');
    const actionText = isCurrentlyVisible ? 'deshabilitar' : 'habilitar';

    const {value: selection} = await Swal.fire({
        title: `¿Cómo desea ${actionText} la pestaña "${tabName}"?`,
        icon: 'question',
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: '<i class="fa-solid fa-user me-1"></i> SOLO PARA ESTE EMPLEADO',
        denyButtonText: '<i class="fa-solid fa-users me-1"></i> PARA TODOS LOS EMPLEADOS',
        cancelButtonText: 'CANCELAR',
        buttonsStyling: false,
        customClass: {
            actions: 'swal2-actions-vertical gap-2 w-100 px-4',
            confirmButton: 'btn-dark-blue-rectangle w-100 py-2',
            denyButton: 'btn-green-rectangle w-100 py-2',
            cancelButton: 'btn-dark-blue-rectangle-outline w-100 py-2'
        }
    });

    const wizardRoot = document.getElementById('employeeWizardContainer');
    const personId = wizardRoot ? wizardRoot.dataset.personId : null;
    const tabId = btn.dataset.tabTarget;

    if (selection === true) {
        // Lógica individual
        try {
            const res = await fetch('/employee/api/profile-visibility/', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRFToken': getCookie('csrftoken'),
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: JSON.stringify({
                    person_id: personId,
                    user_id: personId,
                    tab_id: tabId,
                    is_visible: !isCurrentlyVisible
                })
            });
            const data = await res.json();
            if (data.success) {
                checkElement.classList.toggle('visible', !isCurrentlyVisible);
                checkElement.innerHTML = !isCurrentlyVisible ? '<i class="fa-solid fa-check"></i>' : '';
                Swal.fire({
                    icon: 'success',
                    title: '¡Actualizado!',
                    text: `Pestaña actualizada para este empleado.`,
                    timer: 1500,
                    showConfirmButton: false
                });
            } else {
                Swal.fire('Atención', data.message || 'No se pudo actualizar.', 'warning');
            }
        } catch (e) {
            Swal.fire('Error', 'Problema de conexión con el servidor', 'error');
        }
    } else if (selection === false) {
        // Lógica masiva
        try {
            const formData = new FormData();
            formData.append('tab_id', tabId);
            formData.append('is_visible', (!isCurrentlyVisible).toString());

            const res = await fetch('/employee/api/bulk-visibility/', {
                method: 'POST',
                headers: {
                    'X-CSRFToken': getCookie('csrftoken'),
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: formData
            });
            const data = await res.json();
            if (data.success) {
                checkElement.classList.toggle('visible', !isCurrentlyVisible);
                checkElement.innerHTML = !isCurrentlyVisible ? '<i class="fa-solid fa-check"></i>' : '';
                Swal.fire({
                    icon: 'success',
                    title: '¡Éxito Masivo!',
                    text: `Se ha ${!isCurrentlyVisible ? 'habilitado' : 'deshabilitado'} para todos los empleados.`,
                    timer: 1500,
                    showConfirmButton: false
                });
            } else {
                Swal.fire('Atención', data.message || 'Error en acción masiva.', 'warning');
            }
        } catch (e) {
            Swal.fire('Error', 'No se pudo realizar la acción masiva', 'error');
        }
    }
}

/**
 * 4. Paginación Local para Acciones de Personal
 */
function initActionsLocalPagination() {
    const container = document.querySelector('[data-action-history-table]');
    const table = container?.querySelector('#actions-personal-table');
    if (!container || !table) return;

    const manager = table._tableManager;
    if (!manager) {
        window.setTimeout(initActionsLocalPagination, 0);
        return;
    }

    const searchInput = container.querySelector('#action-search-input');
    const clearButton = container.querySelector('#action-clear-btn');
    if (searchInput && !searchInput._actionSearchHandler) {
        searchInput._actionSearchHandler = () => {
            manager.filterState.search = searchInput.value.toLowerCase().trim();
            manager.applyGlobalFilters();
        };
        searchInput.addEventListener('input', searchInput._actionSearchHandler);
    }
    if (clearButton && !clearButton._actionClearHandler) {
        clearButton._actionClearHandler = () => {
            if (searchInput) searchInput.value = '';
            manager.filterState.search = '';
            manager.applyGlobalFilters();
        };
        clearButton.addEventListener('click', clearButton._actionClearHandler);
    }
}

/**
 * 5. Foto de Perfil
 */
function initDetailPhotoUpload() {
    const photoInput = document.getElementById('detailPhotoInput');
    const photoForm = document.getElementById('detailPhotoForm');
    const btnSave = document.getElementById('btnSaveDetailPhoto');
    const imgPreview = document.getElementById('detailAvatarImg');
    const placeholder = document.getElementById('detailAvatarPlaceholder');
    const photoWrapper = document.getElementById('detailPhotoPreviewWrapper');

    if (!photoInput || !photoForm) return;

    const fitPhotoFrame = (image) => {
        if (!photoWrapper || !image.naturalWidth || !image.naturalHeight) return;

        const aspectRatio = image.naturalWidth / image.naturalHeight;
        const maxFrameWidth = 108;
        const maxFrameHeight = 116;
        const minFrameWidth = 78;
        let frameWidth = maxFrameWidth;
        let frameHeight = Math.round(frameWidth / aspectRatio);

        if (frameHeight > maxFrameHeight) {
            frameHeight = maxFrameHeight;
            frameWidth = Math.round(frameHeight * aspectRatio);
        }

        if (frameWidth < minFrameWidth) {
            frameWidth = minFrameWidth;
            frameHeight = Math.round(frameWidth / aspectRatio);
        }

        photoWrapper.style.width = `${frameWidth}px`;
        photoWrapper.style.height = `${frameHeight}px`;
    };

    if (imgPreview) {
        imgPreview.addEventListener('load', () => fitPhotoFrame(imgPreview));
        if (imgPreview.complete) fitPhotoFrame(imgPreview);
    }

    photoInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                if (imgPreview) {
                    imgPreview.src = event.target.result;
                    imgPreview.addEventListener('load', () => fitPhotoFrame(imgPreview), {once: true});
                    imgPreview.classList.remove('hidden');
                }
                if (placeholder) {
                    placeholder.classList.add('hidden');
                }
                if (btnSave) {
                    btnSave.classList.remove('hidden');
                }
            };
            reader.readAsDataURL(file);
        }
    });

    photoForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (window.submitAjaxForm) {
            window.submitAjaxForm(e, () => {
                if (btnSave) btnSave.classList.add('hidden');
            });
        } else {
            photoForm.submit();
        }
    });
}

// Delegación global para modales de detalle de acciones de personal
$(document).on('click', '.js-close-detail-modal', function () {
    $('#action-modal-employee').empty();
    $('body, html').removeClass('modal-open no-scroll');
});

$(document).on('click', '#action-modal-employee .modal-overlay', function (e) {
    if (e.target === this) {
        $('#action-modal-employee').empty();
        $('body, html').removeClass('modal-open no-scroll');
    }
});

$(document).off('click', '.js-view-action-detail').on('click', '.js-view-action-detail', function (e) {
    e.preventDefault();
    const url = $(this).data('url');
    const modalPlaceholder = $('#action-modal-employee');

    fetch(url, {headers: {'X-Requested-With': 'XMLHttpRequest'}})
        .then(async response => {
            const contentType = (response.headers.get('content-type') || '').toLowerCase();
            const body = await response.text();

            if (!response.ok) {
                console.error('Respuesta completa del detalle:', {
                    url: response.url,
                    status: response.status,
                    statusText: response.statusText,
                    body
                });
                const responsePreview = body.replace(/\s+/g, ' ').trim().slice(0, 500);
                throw new Error(
                    `HTTP ${response.status} ${response.statusText} en ${response.url}. ` +
                    `Respuesta: ${responsePreview || '(vacía)'}`
                );
            }

            if (contentType.includes('application/json')) {
                try {
                    return JSON.parse(body);
                } catch (error) {
                    throw new Error(`JSON inválido (${response.status}) en ${response.url}`);
                }
            }

            return body;
        })
        .then(payload => {
            const html = typeof payload === 'string' ? payload : payload && payload.html;
            if (typeof html === 'string' && html.trim()) {
                modalPlaceholder.html(html);
                modalPlaceholder.find('.modal-overlay').first()
                    .removeClass('hidden')
                    .css('display', 'flex');
                $('body').addClass('modal-open');
            } else {
                Swal.fire("Error", "Respuesta inválida del servidor.", "error");
            }
        })
        .catch(err => {
            console.error('Error al cargar el detalle de la acción:', err);
            Swal.fire({
                icon: 'error',
                title: 'Error al cargar detalle',
                html: `<pre style="white-space: pre-wrap; text-align: left; max-height: 260px; overflow: auto;">${String(err.message || 'Error desconocido').replace(/[<>&]/g, character => ({
                    '<': '&lt;',
                    '>': '&gt;',
                    '&': '&amp;'
                }[character]))}</pre>`,
                width: 700
            });
        });
});
/**
 * Callback tras actualizar los datos desde el modal de edición
 */
window.onPersonUpdatedSuccess = function (data) {
    if (!data) return;

    // 1. Reemplazar el contenido completo de la pestaña de Datos Personales
    const tabPersonal = document.getElementById('tab-pane-personal');
    if (tabPersonal && data.tab_html) {
        tabPersonal.innerHTML = data.tab_html;

        // Re-inicializar el listener del input/form de foto de la pestaña recién inyectada
        if (typeof initDetailPhotoUpload === 'function') {
            initDetailPhotoUpload();
        }
    }

    // 2. Actualizar el Banner Institucional superior (Nombre y Cédula)
    const bannerTitle = document.querySelector('.banner-info-employee-detail h1');
    if (bannerTitle && data.full_name) {
        bannerTitle.textContent = data.full_name;
    }

    const bannerBadges = document.querySelectorAll('.banner-badges-group .banner-badge-info');
    if (bannerBadges.length > 0 && data.document_number) {
        bannerBadges[0].innerHTML = `<i class="fa-solid fa-id-card me-1"></i> ${data.document_number}`;
    }
};
/**
 * 6. Gestión Dinámica de Cargas Familiares (Hijos) en Modal de Configuración de Nómina
 */
document.addEventListener('click', (e) => {
    // 1. Botón "+ Agregar Hijo/a"
    const addBtn = e.target.closest('#btnAddDependentRow');
    if (addBtn) {
        const modal = addBtn.closest('.modal-overlay') || document;
        const tbody = modal.querySelector('#dependentsTbody');
        const tpl = modal.querySelector('#emptyDependentRowTpl');
        const totalFormsInput = modal.querySelector('input[name$="-TOTAL_FORMS"]');

        if (!tbody || !tpl || !totalFormsInput) return;

        const idx = parseInt(totalFormsInput.value, 10) || 0;
        const html = tpl.innerHTML.replace(/__prefix__/g, idx);
        tbody.insertAdjacentHTML('beforeend', html);
        totalFormsInput.value = idx + 1;

        const newRow = tbody.lastElementChild;
        const chk = newRow?.querySelector('.js-dep-disability');
        const dateInput = newRow?.querySelector('.js-dep-birthdate');
        if (chk && dateInput) {
            dateInput.required = !chk.checked;
        }
        return;
    }

    // 2. Botón Eliminar fila
    const removeBtn = e.target.closest('.js-remove-dependent');
    if (removeBtn) {
        const row = removeBtn.closest('.dependent-row');
        if (!row) return;

        const delCheckbox = row.querySelector('input[type="checkbox"][name$="-DELETE"]');
        if (delCheckbox) {
            delCheckbox.checked = true;
            row.style.display = 'none';
            const dateInput = row.querySelector('.js-dep-birthdate');
            if (dateInput) dateInput.required = false;
        } else {
            row.remove();
        }
    }
});

// Al marcar/desmarcar "Discapacidad", la fecha de nacimiento deja de ser obligatoria
document.addEventListener('change', (e) => {
    if (e.target.classList.contains('js-dep-disability')) {
        const row = e.target.closest('.dependent-row');
        const dateInput = row?.querySelector('.js-dep-birthdate');
        if (dateInput) {
            dateInput.required = !e.target.checked;
        }
    }
});
/* =========================================================================
   BUSCADOR DE LA PESTAÑA: ACCIONES DE PERSONAL
   ========================================================================= */
const actionSearchInput = document.getElementById('action-search-input');
const actionClearBtn = document.getElementById('action-clear-btn');
const actionTbody = document.querySelector('[data-action-tbody]');

if (actionSearchInput && actionTbody) {
    const filterActionRows = () => {
        const query = actionSearchInput.value.trim().toLowerCase();
        const rows = actionTbody.querySelectorAll('[data-action-row]');

        rows.forEach((row) => {
            const text = row.textContent.toLowerCase();
            row.style.display = text.includes(query) ? '' : 'none';
        });
    };

    actionSearchInput.addEventListener('input', filterActionRows);

    if (actionClearBtn) {
        actionClearBtn.addEventListener('click', () => {
            actionSearchInput.value = '';
            filterActionRows();
            actionSearchInput.focus();
        });
    }
}
/* =========================================================================
   PESTAÑA VACACIONES: DELEGACIÓN AL NÚCLEO GLOBAL (openAjaxModal)
   ========================================================================= */
(function () {
    if (window.__employeeVacationActionsBound) return;

    document.addEventListener('click', function (event) {
        const hourBtn = event.target.closest('[data-open-hour-permit]');
        if (hourBtn) {
            event.preventDefault();
            window.openAjaxModal(`/vacation/requests/create-hour-permit/${hourBtn.dataset.employeeId}/`);
            return;
        }

        const dayBtn = event.target.closest('[data-open-day-permit]');
        if (dayBtn) {
            event.preventDefault();
            window.openAjaxModal(`/vacation/requests/create-day-permit/${dayBtn.dataset.employeeId}/`);
            return;
        }

        const liqBtn = event.target.closest('[data-open-liquidation]');
        if (liqBtn) {
            event.preventDefault();
            window.openAjaxModal(`/vacation/requests/create-liquidation/${liqBtn.dataset.employeeId}/`);
            return;
        }

        const vacHistBtn = event.target.closest('[data-open-vacation-history]');
        if (vacHistBtn) {
            event.preventDefault();
            window.openAjaxModal(`/vacation/requests/vacation-history/${vacHistBtn.dataset.balanceId}/`);
            return;
        }

        const permitHistBtn = event.target.closest('[data-open-permit-history]');
        if (permitHistBtn) {
            event.preventDefault();
            window.openAjaxModal(`/vacation/requests/permit-history/${permitHistBtn.dataset.balanceId}/`);
        }
    });

    window.__employeeVacationActionsBound = true;
})();
/* =========================================================================
   MODAL DETALLE DE ACCIÓN DE PERSONAL: CIERRE Y FALLBACK DE AVATAR
   ========================================================================= */
document.addEventListener('click', function (event) {
    const closeBtn = event.target.closest('.js-close-detail-modal');
    if (!closeBtn) return;

    if (window.App?.Modal && typeof window.App.Modal.closeModal === 'function') {
        window.App.Modal.closeModal();
    }
});

document.addEventListener(
    'error',
    function (event) {
        const img = event.target;
        if (!img.matches || !img.matches('.js-avatar-fallback')) return;

        img.classList.add('is-hidden');
        const placeholder = img.nextElementSibling;
        if (placeholder) {
            placeholder.classList.remove('is-hidden');
        }
    },
    true
);
/* =========================================================================
   MODAL DE AUDITORÍA DEL EXPEDIENTE
   ========================================================================= */
(function () {
    if (window.__personAuditModalBound) return;

    document.addEventListener('click', function (event) {
        const filterBtn = event.target.closest('[data-audit-filter]');
        if (!filterBtn) return;

        event.preventDefault();
        const overlay = filterBtn.closest('#personAuditOverlay');
        const baseUrl = overlay?.dataset.auditUrl;
        if (!baseUrl) return;

        const mode = filterBtn.dataset.auditFilter;
        let url = baseUrl;

        if (mode === 'all') {
            url += `${baseUrl.includes('?') ? '&' : '?'}show_all=1`;
        } else {
            const start = overlay.querySelector('#auditStartDate')?.value;
            const end = overlay.querySelector('#auditEndDate')?.value;
            if (!start || !end) {
                if (typeof window.showToast === 'function') {
                    window.showToast('Seleccione ambas fechas para filtrar.', 'warning');
                }
                return;
            }
            const params = new URLSearchParams({start_date: start, end_date: end});
            url += `${baseUrl.includes('?') ? '&' : '?'}${params.toString()}`;
        }

        window.openAjaxModal(url);
    });

    document.addEventListener('input', function (event) {
        const input = event.target.closest('[data-audit-search]');
        if (!input) return;

        const overlay = input.closest('#personAuditOverlay');
        if (!overlay) return;

        const query = input.value.trim().toLowerCase();
        const rows = overlay.querySelectorAll('#personAuditTable tbody tr:not(#emptyAuditRow)');
        let visibleCount = 0;

        rows.forEach((row) => {
            const match = row.textContent.toLowerCase().includes(query);
            row.classList.toggle('hidden', !match);
            if (match) visibleCount++;
        });

        const badge = overlay.querySelector('#auditRowCountBadge');
        if (badge) {
            badge.textContent = `${visibleCount} registros`;
        }
    });

    window.__personAuditModalBound = true;
})();