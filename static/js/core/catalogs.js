/**
 * SIGETH - Controlador del Submódulo de Catálogos (Core)
 * ES6+ Modular, sin HTML en JS y conectado a TableManager y sigeth.js.
 */
import {
    openAjaxModal,
    submitAjaxForm,
    toggleStatusAjax,
    refreshCurrentTable
} from '../sigeth.js';
import {fetchTablePage} from '../table-manager.js';

class CatalogController {
    constructor() {
        this.searchInput = document.getElementById('table-search');
        this.searchTimer = null;
        this.activeItemsListUrl = null;
    }

    init() {
        this.bindServerSearch();
        this.bindUppercaseInputs();
        this.bindActions();
        this.bindForms();
    }

    bindServerSearch() {
        if (!this.searchInput) return;

        this.searchInput.addEventListener('input', () => {
            clearTimeout(this.searchTimer);
            this.searchTimer = setTimeout(() => {
                fetchTablePage({page: 1});
            }, 300);
        });
    }

    bindUppercaseInputs() {
        document.addEventListener('input', (event) => {
            const input = event.target;
            if (!input || input.dataset.uppercase !== 'true') return;

            const start = input.selectionStart;
            const end = input.selectionEnd;
            const upperValue = input.value.toUpperCase();

            if (input.value !== upperValue) {
                input.value = upperValue;
                if (typeof start === 'number' && typeof end === 'number') {
                    input.setSelectionRange(start, end);
                }
            }
        });
    }

    bindActions() {
        document.addEventListener('click', (event) => {
            const trigger = event.target.closest('[data-action]');
            if (!trigger) return;

            const action = trigger.dataset.action;

            if (action === 'toggle-catalog') {
                event.preventDefault();
                const isActive = trigger.dataset.status === 'true';
                toggleStatusAjax(trigger.dataset.url, trigger.dataset.name, isActive);
                return;
            }

            if (action === 'add-item' || action === 'edit-item') {
                event.preventDefault();
                this.activeItemsListUrl = trigger.dataset.itemsListUrl || null;
                openAjaxModal(trigger.dataset.modalUrl);
                return;
            }

            if (action === 'toggle-item') {
                event.preventDefault();
                const isActive = trigger.dataset.status === 'true';
                const listUrl = trigger.dataset.itemsListUrl;

                toggleStatusAjax(trigger.dataset.url, trigger.dataset.name, isActive, () => {
                    refreshCurrentTable();
                    if (listUrl) openAjaxModal(listUrl);
                });
            }
        });
    }

    bindForms() {
        document.addEventListener('submit', (event) => {
            const form = event.target;
            if (!form) return;

            if (form.id === 'catalogForm') {
                submitAjaxForm(event, () => {
                    refreshCurrentTable();
                });
                return;
            }

            if (form.id === 'catalogItemForm') {
                const returnListUrl = this.activeItemsListUrl;
                this.activeItemsListUrl = null;

                submitAjaxForm(event, () => {
                    refreshCurrentTable();
                    if (returnListUrl) {
                        openAjaxModal(returnListUrl);
                    }
                });
            }
        });
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const controller = new CatalogController();
    controller.init();
});