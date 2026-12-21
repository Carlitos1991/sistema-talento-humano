document.addEventListener('DOMContentLoaded', () => {
    initBossAvatarFallbacks(document);
    document.querySelectorAll('[data-role="nomina-photo"]').forEach(photo => {
        if (!(photo instanceof HTMLImageElement)) return;

        const showNominaFallback = () => {
            photo.classList.add('hidden');
            const fallback = photo.parentElement?.querySelector('[data-role="nomina-photo-fallback"]');
            if (fallback) fallback.classList.remove('hidden');
        };

        photo.addEventListener('error', showNominaFallback, {once: true});
        if (photo.complete && photo.naturalWidth === 0) {
            showNominaFallback();
            return;
        }

        const fitNominaPhoto = () => {
            if (!photo.naturalWidth || !photo.naturalHeight) return;

            const maxHeight = 68;
            const maxWidth = 58;
            const minWidth = 44;
            let height = maxHeight;
            let width = Math.round(height * photo.naturalWidth / photo.naturalHeight);

            if (width > maxWidth) {
                width = maxWidth;
                height = Math.round(width * photo.naturalHeight / photo.naturalWidth);
            }

            if (width < minWidth) {
                width = minWidth;
                height = Math.round(width * photo.naturalHeight / photo.naturalWidth);
            }

            photo.dataset.photoWidth = String(width);
            photo.dataset.photoHeight = String(height);
        };

        photo.addEventListener('load', fitNominaPhoto);
        if (photo.complete) fitNominaPhoto();
        photo.addEventListener('click', () => {
            photo.classList.toggle('is-zoomed');
        });
    });

    const returnPositionKey = 'institution-return-position';
    const savedPosition = sessionStorage.getItem(returnPositionKey);
    if (savedPosition) {
        try {
            const position = JSON.parse(savedPosition);
            if (position.url === window.location.href) {
                sessionStorage.removeItem(returnPositionKey);
                window.requestAnimationFrame(() => {
                    window.scrollTo(position.x || 0, position.y || 0);
                });
            }
        } catch (error) {
            sessionStorage.removeItem(returnPositionKey);
            console.error('No se pudo restaurar la posición de la página:', error);
        }
    }

    // 1. Stat cards y filtrado por nivel
    const levelCards = {};
    document.querySelectorAll('[data-level-filter]').forEach(card => {
        const levelId = card.dataset.levelFilter;
        if (levelId) levelCards[levelId] = card;
    });

    window.reloadInstitutionPageAtPosition = function () {
        sessionStorage.setItem(returnPositionKey, JSON.stringify({
            url: window.location.href,
            x: window.scrollX,
            y: window.scrollY
        }));
        window.location.reload();
    };

    window.filterByLevel = function (levelId, clickedCard = null) {
        Object.values(levelCards).forEach(card => {
            if (card) card.classList.add('opacity-low');
        });
        const activeCard = clickedCard || levelCards[levelId];
        if (activeCard) activeCard.classList.remove('opacity-low');

        const managedTable = document.querySelector('table[data-managed-table]');
        if (managedTable && managedTable._tableManager) {
            const target = levelId === 'total' ? 'all' : String(levelId);
            managedTable._tableManager.filterByColumnData('level', target);
        }
    };

    // 2. Navegación jerárquica y búsqueda asíncrona con persistencia en URL
    const initialParams = new URLSearchParams(window.location.search);
    let currentParentId = initialParams.get('parent_id') || null;
    let unitSearchRequestId = 0;
    let unitSearchDebounceTimer = null;

    function getUnitSearchInputElement() {
        return document.querySelector('input[data-filter-param="q"]')
            || document.getElementById('unitSearchInput')
            || document.getElementById('table-search');
    }

    function getInactiveToggleElement() {
        return document.querySelector('input[data-filter-param="show_inactive"]')
            || document.getElementById('toggleInactiveUnits')
            || document.getElementById('show-inactive');
    }

    function getCurrentUnitSearchQuery() {
        const searchInput = getUnitSearchInputElement();
        return searchInput ? searchInput.value.trim() : '';
    }

    function getCurrentShowInactive() {
        const toggle = getInactiveToggleElement();
        return toggle ? toggle.checked : false;
    }

    async function loadUnitsPartial({parentId = null, showInactive = false, query = ''} = {}) {
        const tableWrapper = document.getElementById('table-content-wrapper');
        const baseUrl = tableWrapper?.dataset.partialUrl;
        if (!tableWrapper || !baseUrl) return;
        const requestId = ++unitSearchRequestId;
        const requestParams = new URLSearchParams();
        if (parentId) requestParams.set('parent_id', parentId);
        if (showInactive) requestParams.set('show_inactive', 'true');
        if (query) requestParams.set('q', query);

        const queryString = requestParams.toString();
        const requestUrl = queryString ? `${baseUrl}?${queryString}` : baseUrl;

        try {
            const response = await fetch(requestUrl, {
                headers: {'X-Requested-With': 'XMLHttpRequest'}
            });
            const htmlContent = await response.text();

            if (requestId !== unitSearchRequestId) return;

            tableWrapper.innerHTML = htmlContent;
            initBossAvatarFallbacks(tableWrapper);
            const newTable = document.getElementById('unit-managed-table');
            if (newTable) {
                newTable.dataset.parentId = parentId || '';
                if (typeof TableManager !== 'undefined') {
                    new TableManager(newTable);
                }
            }

            const nextUrl = queryString
                ? `${window.location.pathname}?${queryString}`
                : window.location.pathname;
            window.history.replaceState({}, '', nextUrl);

            if (typeof initWidgets === 'function') {
                initWidgets(tableWrapper);
            }
        } catch (error) {
            console.error('Error cargando tabla parcial de unidades:', error);
        }
    }

    // Restaurar valores de controles desde la URL al cargar
    const searchInput = getUnitSearchInputElement();
    const inactiveToggle = getInactiveToggleElement();
    if (searchInput && initialParams.has('q')) {
        searchInput.value = initialParams.get('q') || '';
    }
    if (inactiveToggle && initialParams.has('show_inactive')) {
        inactiveToggle.checked = initialParams.get('show_inactive') === 'true';
    }

    window.filterByParent = function (parentId) {
        currentParentId = (!parentId || parentId === 'None') ? null : parentId;
        loadUnitsPartial({
            parentId: currentParentId,
            showInactive: getCurrentShowInactive(),
            query: getCurrentUnitSearchQuery()
        });
    };

    if (inactiveToggle) {
        inactiveToggle.addEventListener('change', function (e) {
            e.stopImmediatePropagation();
            loadUnitsPartial({
                parentId: currentParentId,
                showInactive: this.checked,
                query: getCurrentUnitSearchQuery()
            });
        });
    }

    if (searchInput) {
        searchInput.addEventListener('input', function () {
            const query = this.value.trim();
            clearTimeout(unitSearchDebounceTimer);
            unitSearchDebounceTimer = setTimeout(() => {
                loadUnitsPartial({
                    parentId: currentParentId,
                    showInactive: getCurrentShowInactive(),
                    query
                });
            }, 250);
        });
    }

    Object.entries(levelCards).forEach(([levelId, cardElement]) => {
        if (cardElement) {
            cardElement.addEventListener('click', () => window.filterByLevel(levelId, cardElement));
        }
    });

    const btnAddUnit = document.getElementById('btn-add-unit');
    if (btnAddUnit) {
        btnAddUnit.addEventListener('click', () => {
            const createUrl = btnAddUnit.dataset.createUrl;
            if (createUrl) openAjaxModal(createUrl, window.initUnitModal);
        });
    }

    // 3. Visor de organigrama
    const imgElement = document.getElementById('main-image');
    const uploadPlaceholder = document.getElementById('upload-placeholder');
    const toolbar = document.getElementById('toolbar');
    const btnSave = document.getElementById('btn-save-float');
    const uploadForm = document.getElementById('uploadForm');
    const viewerBox = document.getElementById('viewer-box');
    const btnMunicipio = document.getElementById('btn-municipio-link');

    if (viewerBox) {
        if (btnMunicipio) {
            btnMunicipio.addEventListener('click', function () {
                const targetUrl = this.dataset.url;
                if (targetUrl) window.location.href = targetUrl;
            });
        }

        const fileInput = uploadForm ? uploadForm.querySelector('input[type="file"]') : null;
        let currentScale = 1;
        let isDragging = false;
        let startX = 0;
        let startY = 0;
        let translateX = 0;
        let translateY = 0;

        function updateTransform() {
            if (!imgElement) return;
            imgElement.dataset.scale = String(currentScale);
            imgElement.dataset.translateX = String(translateX);
            imgElement.dataset.translateY = String(translateY);
            imgElement.classList.toggle('is-dragging', isDragging);
        }

        function zoomImage(amount) {
            if (!imgElement || imgElement.classList.contains('hidden')) return;
            currentScale = Math.min(5, Math.max(0.1, currentScale + amount));
            updateTransform();
        }

        function resetZoom() {
            currentScale = 1;
            translateX = 0;
            translateY = 0;
            updateTransform();
        }

        const btnZoomIn = document.getElementById('btn-zoom-in');
        const btnZoomOut = document.getElementById('btn-zoom-out');
        const btnReset = document.getElementById('btn-reset');
        const btnDownload = document.getElementById('btn-download');
        const btnTriggerUpload = document.getElementById('btn-trigger-upload');

        if (btnZoomIn) btnZoomIn.addEventListener('click', () => zoomImage(0.1));
        if (btnZoomOut) btnZoomOut.addEventListener('click', () => zoomImage(-0.1));
        if (btnReset) btnReset.addEventListener('click', resetZoom);

        if (btnDownload) {
            btnDownload.addEventListener('click', () => {
                if (!imgElement || !imgElement.src) return;
                const link = document.createElement('a');
                link.href = imgElement.src;
                link.download = 'organigrama_institucional.jpg';
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            });
        }

        function triggerUploadAction() {
            if (fileInput) fileInput.click();
        }

        if (btnTriggerUpload) {
            btnTriggerUpload.addEventListener('click', triggerUploadAction);
        }

        if (uploadPlaceholder) {
            uploadPlaceholder.addEventListener('click', (e) => {
                if (e.target === fileInput) return;
                triggerUploadAction();
            });
        }

        if (fileInput) {
            fileInput.addEventListener('click', (e) => e.stopPropagation());
            fileInput.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (!file) return;

                const reader = new FileReader();
                reader.onload = function (evt) {
                    if (imgElement) {
                        imgElement.src = evt.target.result;
                        imgElement.classList.remove('hidden');
                    }
                    if (uploadPlaceholder) uploadPlaceholder.classList.add('hidden');
                    if (toolbar) toolbar.classList.remove('hidden');
                    if (btnSave) btnSave.classList.remove('hidden');
                    resetZoom();
                };
                reader.readAsDataURL(file);
            });
        }

        if (btnSave && uploadForm) {
            btnSave.addEventListener('click', () => {
                if (fileInput && fileInput.files.length > 0) {
                    uploadForm.submit();
                } else {
                    Swal.fire({
                        icon: 'warning',
                        title: 'Sin archivo',
                        text: 'Por favor seleccione una imagen antes de guardar.'
                    });
                }
            });
        }

        viewerBox.addEventListener('mousedown', (e) => {
            if (e.target.closest('[data-role="viewer-control"]')) return;
            isDragging = true;
            startX = e.clientX - translateX;
            startY = e.clientY - translateY;
            if (imgElement) imgElement.classList.add('is-grabbing');
        });

        window.addEventListener('mouseup', () => {
            isDragging = false;
            if (imgElement) imgElement.classList.remove('is-grabbing');
        });

        window.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            e.preventDefault();
            translateX = e.clientX - startX;
            translateY = e.clientY - startY;
            updateTransform();
        });

        viewerBox.addEventListener('wheel', (e) => {
            if (!imgElement || imgElement.classList.contains('hidden')) return;
            e.preventDefault();
            zoomImage(e.deltaY > 0 ? -0.1 : 0.1);
        });
    }
});

// 4. Modal de unidad: código correlativo desde data-next-code-url
window.initUnitModal = function () {
    const codeInput = document.getElementById('id_code');
    const levelInput = document.getElementById('id_level');
    const parentInput = document.getElementById('id_parent');
    const contextParentInput = document.getElementById('modal-context-parent');
    const contextParentId = contextParentInput ? contextParentInput.value : '';
    const formElement = document.getElementById('unitForm');
    if (!formElement) return;

    const nextCodeBaseUrl = formElement.dataset.nextCodeUrl;
    const isEditing = formElement.dataset.mode === 'update' || formElement.action.includes('update');

    if (!isEditing && nextCodeBaseUrl && codeInput && codeInput.value === '') {
        codeInput.value = 'Calculando...';
        const params = new URLSearchParams({parent_id: contextParentId || 'null'});

        fetch(`${nextCodeBaseUrl}?${params.toString()}`, {
            headers: {'X-Requested-With': 'XMLHttpRequest'}
        })
            .then(res => res.json())
            .then(data => {
                if (!data.success) return;
                codeInput.value = data.next_code;
                if (data.suggested_level && levelInput) {
                    levelInput.value = data.suggested_level;
                }
                if (parentInput) {
                    parentInput.value = contextParentId || '';
                }
            })
            .catch(err => console.error('Error calculando código correlativo:', err));
    }
};

window.bindUnitModalForm = function () {
    window.initUnitModal();
    const form = document.getElementById('unitForm');
    if (form) {
        form.onsubmit = function (e) {
            submitAjaxForm(e, (data) => {
                closeModal();
                showToast(data.message || 'Unidad guardada correctamente.', 'success');
                setTimeout(() => location.reload(), 600);
            });
        };
    }
};

window.bindUnitCreateModal = window.bindUnitModalForm;

// 5. Entregables (acordeón y recarga parcial desde data-partial-url)
window.refreshDeliverablesTable = function () {
    const wrapper = document.getElementById('deliverables-table-wrapper');
    const partialUrl = wrapper?.dataset.partialUrl;
    if (!wrapper || !partialUrl) return;

    fetch(partialUrl, {headers: {'X-Requested-With': 'XMLHttpRequest'}})
        .then(res => res.text())
        .then(html => {
            wrapper.innerHTML = html;
            wrapper.classList.remove('hidden');
            if (typeof initWidgets === 'function') {
                initWidgets(wrapper);
            }
        })
        .catch(err => console.error('Error actualizando entregables:', err));
};

window.bindDeliverableForm = function () {
    const root = document.getElementById('modal-root');
    const form = root ? root.querySelector('form') : null;
    if (form) {
        form.onsubmit = function (e) {
            submitAjaxForm(e, (data) => {
                closeModal();
                showToast(data.message || 'Entregable guardado correctamente.', 'success');
                window.refreshDeliverablesTable();
            });
        };
    }
};

window.toggleDeliverablesAccordion = function (headerElement) {
    const contentElement = document.getElementById('deliverables-table-wrapper');
    const indicatorIcon = headerElement.querySelector('[data-role="accordion-indicator"]');
    if (!contentElement) return;

    const isHidden = contentElement.classList.toggle('hidden');
    if (indicatorIcon) {
        indicatorIcon.classList.toggle('fa-chevron-up', !isHidden);
        indicatorIcon.classList.toggle('fa-chevron-down', isHidden);
    }
};

// 6. Modal estático: reubicar unidad (URLs desde data-*-url y <option> vía DOM)
function setSelectPlaceholder(selectEl, text) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = text;
    selectEl.replaceChildren(option);
}

window.initRelocateUnitModal = function (unitId, triggerEl = null) {
    const modalEl = document.getElementById('relocate-modal-container');
    const formElement = document.getElementById('relocateForm');
    const parentSelect = document.getElementById('id_new_parent');
    if (!modalEl || !formElement) return;

    const detailUrl = triggerEl?.dataset.detailUrl || modalEl.dataset.detailUrl;
    const parentsUrl = triggerEl?.dataset.parentsUrl || modalEl.dataset.parentsUrl;
    const changeParentUrl = triggerEl?.dataset.changeParentUrl || modalEl.dataset.changeParentUrl;
    if (!detailUrl || !parentsUrl || !changeParentUrl) return;

    formElement.reset();
    const errorContainer = document.getElementById('errorContainer');
    if (errorContainer) errorContainer.classList.add('hidden');

    if (parentSelect) {
        setSelectPlaceholder(parentSelect, '--- Cargando unidades disponibles ---');
        if (typeof $ !== 'undefined' && $(parentSelect).hasClass('select2-hidden-accessible')) {
            $(parentSelect).select2('destroy');
        }
    }

    fetch(detailUrl, {headers: {'X-Requested-With': 'XMLHttpRequest'}})
        .then(response => response.json())
        .then(res => {
            if (!res.success || !res.data) return null;

            const nameField = document.getElementById('unitNameField');
            const parentField = document.getElementById('currentParentField');
            if (nameField) nameField.value = res.data.name || '';
            if (parentField) parentField.value = res.data.parent_name || 'Sin padre (Nivel Raíz)';

            const params = new URLSearchParams({
                level_id: String(res.data.level),
                direct_parent_only: 'false'
            });
            return fetch(`${parentsUrl}?${params.toString()}`, {
                headers: {'X-Requested-With': 'XMLHttpRequest'}
            });
        })
        .then(response => (response ? response.json() : null))
        .then(data => {
            if (parentSelect && data && Array.isArray(data.results)) {
                setSelectPlaceholder(parentSelect, '--- Seleccione Nueva Unidad Padre ---');
                data.results.forEach(item => {
                    if (String(item.id) !== String(unitId)) {
                        const option = document.createElement('option');
                        option.value = item.id;
                        option.textContent = item.text;
                        parentSelect.appendChild(option);
                    }
                });

                if (typeof initWidgets === 'function') {
                    initWidgets(modalEl);
                } else if (typeof $ !== 'undefined' && $.fn.select2) {
                    $(parentSelect).select2({
                        width: '100%',
                        dropdownParent: $(modalEl)
                    });
                }
            }

            formElement.onsubmit = function (event) {
                event.preventDefault();
                const newParentId = document.getElementById('id_new_parent')?.value;
                if (!newParentId) {
                    Swal.fire({
                        icon: 'warning',
                        title: 'Atención',
                        text: 'Por favor seleccione la nueva unidad padre.'
                    });
                    return;
                }

                const formData = new FormData();
                formData.append('parent', newParentId);

                fetch(changeParentUrl, {
                    method: 'POST',
                    body: formData,
                    headers: {
                        'X-Requested-With': 'XMLHttpRequest',
                        'X-CSRFToken': typeof getCSRF === 'function' ? getCSRF() : ''
                    }
                })
                    .then(res => res.json())
                    .then(payload => {
                        if (payload.success) {
                            closeModal('relocate-modal-container');
                            showToast(payload.message || 'Unidad reubicada correctamente.', 'success');
                            setTimeout(() => location.reload(), 600);
                        } else {
                            Swal.fire({
                                icon: 'warning',
                                title: 'Atención',
                                text: payload.message || 'No se pudo reubicar la unidad.'
                            });
                        }
                    })
                    .catch(err => {
                        console.error('Error reubicando unidad:', err);
                        Swal.fire({
                            icon: 'error',
                            title: 'Error',
                            text: 'Error de comunicación con el servidor.'
                        });
                    });
            };
        })
        .catch(err => console.error('Error inicializando modal de reubicación:', err));
};

// 7. Exportaciones y delegación de acciones
window.exportUnitEmployees = function (_unitId, statusCode) {
    const detailContainer = document.getElementById('institutionUnitDetail');
    const exportBaseUrl = detailContainer?.dataset.exportEmployeesUrl;
    if (!exportBaseUrl || !statusCode) return;
    window.location.href = `${exportBaseUrl}?status=${encodeURIComponent(statusCode)}`;
};

function initBossAvatarFallbacks(scope = document) {
    scope.querySelectorAll('img[data-role="boss-avatar"]').forEach((img) => {
        if (img.dataset.fallbackBound === 'true') return;
        img.dataset.fallbackBound = 'true';

        const showFallback = () => {
            img.classList.add('hidden');
            const fallback = img.parentElement?.querySelector('[data-role="boss-avatar-fallback"]');
            if (fallback) fallback.classList.remove('hidden');
        };

        img.addEventListener('error', showFallback, {once: true});

        if (img.complete && img.naturalWidth === 0) {
            showFallback();
        }
    });
}

document.addEventListener('click', (event) => {
    const exportBtn = event.target.closest('[data-export-status]');
    if (exportBtn) {
        const statusCode = exportBtn.dataset.exportStatus;
        if (statusCode) window.exportUnitEmployees(null, statusCode);
        return;
    }

    const parentTrigger = event.target.closest('[data-action="filter-parent"]');
    if (parentTrigger && typeof window.filterByParent === 'function') {
        event.preventDefault();
        window.filterByParent(parentTrigger.dataset.parentId || '');
        return;
    }

    const relocateTrigger = event.target.closest('[data-action="relocate-unit"]');
    if (relocateTrigger) {
        event.preventDefault();
        window.initRelocateUnitModal(relocateTrigger.dataset.unitId, relocateTrigger);
        return;
    }


    const toggleTrigger = event.target.closest('[data-toggle-url]');
    if (toggleTrigger && typeof window.toggleStatusAjax === 'function') {
        event.preventDefault();
        window.toggleStatusAjax(
            toggleTrigger.dataset.toggleUrl,
            toggleTrigger.dataset.itemName || 'este registro',
            toggleTrigger.dataset.currentStatus === 'true'
        );
        return;
    }

    const deleteTrigger = event.target.closest('[data-delete-url]');
    if (deleteTrigger && typeof window.deleteRecordAjax === 'function') {
        event.preventDefault();
        window.deleteRecordAjax(
            deleteTrigger.dataset.deleteUrl,
            deleteTrigger.dataset.itemName || 'este registro'
        );
    }
});