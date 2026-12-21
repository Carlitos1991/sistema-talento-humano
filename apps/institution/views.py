"""
Módulo de Vistas para la Gestión Institucional y Estructura Organizacional (SIGETH).
Maneja operaciones CRUD, navegación jerárquica (drill-down), asignación de jefaturas,
gestión atómica de entregables y exportación a Excel.
"""

from django.contrib.auth.decorators import login_required, permission_required
from django.contrib.auth.mixins import LoginRequiredMixin, PermissionRequiredMixin
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, render, redirect
from django.template.loader import render_to_string
from django.utils.decorators import method_decorator
from django.views.decorators.http import require_POST
from django.views.generic import ListView, CreateView, UpdateView, DetailView, View
from core.pagination import paginate_queryset
from core.exceptions import DomainError
from .forms import (
    AdministrativeUnitForm,
    OrganizationalLevelForm,
    DeliverableForm,
    OrganigramForm,
    AssignBossForm,
)
from .models import AdministrativeUnit, OrganizationalLevel, Deliverable
from .selectors import (
    get_descendant_unit_ids,
    get_unit_queryset,
    get_unit_stats_counts,
    get_unit_detail_children,
    get_unit_active_employees,
    get_unit_deliverables,
    get_unit_boss_detail_data,
    get_levels_queryset,
    get_level_counts,
    get_parent_candidates,
    search_active_employees,
    get_administrative_children_candidates,
    get_suggested_next_code,
    get_latest_organigram,
    get_root_active_units,
    get_unit_by_pk,
)
from .services import (
    get_consolidated_unit_employee_stats,
    build_unit_employees_workbook,
    build_level_stats_payload,
    create_administrative_unit,
    update_administrative_unit,
    change_unit_parent,
    toggle_unit_status,
    assign_unit_boss,
    create_organizational_level,
    toggle_level_status,
    soft_delete_deliverable,
    invalidate_level_stats_cache,
)


class UnitListView(LoginRequiredMixin, PermissionRequiredMixin, ListView):
    """Vista principal de la estructura organizacional."""
    model = AdministrativeUnit
    template_name = 'institution/unit_list.html'
    context_object_name = 'units'
    paginate_by = 10
    permission_required = 'institution.view_administrativeunit'

    def get_queryset(self):
        q = self.request.GET.get('q')
        parent_id = self.request.GET.get('parent_id')
        return get_unit_queryset(
            q=q,
            show_inactive=self.request.GET.get('show_inactive') == 'true',
            parent_id=parent_id,
            root_only=not (q or parent_id),
        )

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        context['form'] = AdministrativeUnitForm()
        context['current_parent_id'] = self.request.GET.get('parent_id') or ''
        return context

    def get(self, request, *args, **kwargs):
        if request.headers.get('x-requested-with') == 'XMLHttpRequest':
            page_obj = paginate_queryset(request, self.get_queryset(), per_page=self.paginate_by)
            context = {
                'units': page_obj.object_list,
                'page_obj': page_obj,
                'paginator': page_obj.paginator,
                'form': AdministrativeUnitForm(),
                'current_parent_id': request.GET.get('parent_id') or '',
            }
            html = render_to_string('institution/partials/partial_unit_table.html', context, request=request)
            return JsonResponse({'html': html})
        return super().get(request, *args, **kwargs)


class UnitCreateView(LoginRequiredMixin, PermissionRequiredMixin, CreateView):
    """Creación modal de unidades administrativas vía AJAX."""
    model = AdministrativeUnit
    form_class = AdministrativeUnitForm
    template_name = 'institution/modals/modal_unit_form.html'
    permission_required = 'institution.add_administrativeunit'

    def post(self, request, *args, **kwargs):
        form = self.get_form()
        if form.is_valid():
            _, message = create_administrative_unit(form=form, actor=request.user)
            return JsonResponse({
                'success': True,
                'message': message,
                'new_stats': get_unit_stats_counts(),
            })
        return JsonResponse({'success': False, 'errors': form.errors}, status=400)


class UnitDetailView(LoginRequiredMixin, PermissionRequiredMixin, DetailView):
    """Vista integral de detalle de una dependencia."""
    model = AdministrativeUnit
    template_name = 'institution/institution_unit_detail.html'
    context_object_name = 'unit'
    permission_required = 'institution.view_administrativeunit'

    def get_object(self, queryset=None):
        try:
            return get_unit_by_pk(self.kwargs['pk'])
        except AdministrativeUnit.DoesNotExist:
            raise Http404

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        current_unit = self.object
        descendant_ids = get_descendant_unit_ids(current_unit)

        context['unit_stats'] = get_consolidated_unit_employee_stats(current_unit)
        context['deliverables'] = get_unit_deliverables(current_unit)
        context['children'] = get_unit_detail_children(current_unit)
        context['employees'] = get_unit_active_employees([current_unit.pk])
        context['descendant_unit_ids'] = descendant_ids
        context['form'] = AdministrativeUnitForm()
        return context


class UnitDetailJsonView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Endpoint JSON con la información base de una unidad para alimentar modales de edición."""
    permission_required = 'institution.view_administrativeunit'

    def get(self, request, pk):
        try:
            unit = get_unit_by_pk(pk)
        except AdministrativeUnit.DoesNotExist:
            return JsonResponse({'success': False, 'error': 'Unidad no encontrada.'}, status=404)
        data = {
            'name': unit.name,
            'level': unit.level_id,
            'parent': unit.parent_id,
            'parent_name': unit.parent.name if unit.parent else None,
            'parent_level': unit.parent.level_id if unit.parent else None,
            'boss': unit.boss_id,
            'boss_data': get_unit_boss_detail_data(unit),
            'code': unit.code,
            'address': unit.address or '',
            'phone': unit.phone or '',
            'is_active': unit.is_active,
        }
        return JsonResponse({'success': True, 'data': data})


class UnitUpdateView(LoginRequiredMixin, PermissionRequiredMixin, UpdateView):
    """Actualización modal de dependencias administrativas vía AJAX."""
    model = AdministrativeUnit
    form_class = AdministrativeUnitForm
    template_name = 'institution/modals/modal_unit_form.html'
    permission_required = 'institution.change_administrativeunit'

    def post(self, request, *args, **kwargs):
        self.object = self.get_object()
        original_boss = self.object.boss
        form = self.get_form()

        if form.is_valid():
            _, message = update_administrative_unit(
                form=form,
                original_boss=original_boss,
                actor=request.user,
            )
            return JsonResponse({'success': True, 'message': message})
        return JsonResponse({'success': False, 'errors': form.errors}, status=400)


class UnitChangeParentView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Procesa el cambio de unidad padre en la jerarquía."""
    permission_required = 'institution.change_administrativeunit'

    def post(self, request, pk):
        unit = get_object_or_404(AdministrativeUnit, pk=pk)
        new_parent_id = request.POST.get('parent')
        try:
            updated_unit = change_unit_parent(
                unit=unit,
                new_parent_id=new_parent_id,
                actor=request.user,
            )
            return JsonResponse({
                'success': True,
                'message': f'Unidad "{updated_unit.name}" reubicada correctamente.',
            })
        except DomainError as exc:
            return JsonResponse({
                'success': False,
                'message': exc.message,
                'field': exc.field,
            }, status=400)


@method_decorator(require_POST, name='dispatch')
class UnitToggleStatusView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Activa o desactiva lógicamente una unidad administrativa."""
    permission_required = 'institution.change_administrativeunit'

    def post(self, request, pk):
        unit = get_object_or_404(AdministrativeUnit, pk=pk)
        updated_unit = toggle_unit_status(unit=unit, actor=request.user)
        status_label = 'activada' if updated_unit.is_active else 'desactivada'
        return JsonResponse({
            'success': True,
            'message': f'La unidad "{updated_unit.name}" ha sido {status_label}.',
        })


@login_required
@permission_required('institution.view_administrativeunit', raise_exception=True)
def unit_partial_table(request):
    """Renderiza exclusivamente la tabla de unidades para recargas AJAX."""
    q = request.GET.get('q')
    parent_id = request.GET.get('parent_id')
    qs = get_unit_queryset(
        q=q,
        show_inactive=request.GET.get('show_inactive') == 'true',
        parent_id=parent_id,
        root_only=not (q or parent_id),
    )
    page_obj = paginate_queryset(request, qs, per_page=10)
    html = render_to_string(
        'institution/partials/partial_unit_table.html',
        {
            'units': page_obj.object_list,
            'page_obj': page_obj,
            'paginator': page_obj.paginator,
            'current_parent_id': parent_id or '',
        },
        request=request,
    )
    return HttpResponse(html)


class UnitAssignBossView(LoginRequiredMixin, PermissionRequiredMixin, UpdateView):
    """Asigna o transfiere el jefe inmediato responsable de una dependencia."""
    model = AdministrativeUnit
    form_class = AssignBossForm
    template_name = 'institution/modals/modal_assign_boss.html'
    permission_required = 'institution.change_administrativeunit'

    def post(self, request, *args, **kwargs):
        self.object = self.get_object()
        form = self.get_form()
        if form.is_valid():
            try:
                _, message = assign_unit_boss(
                    unit_id=self.object.pk,
                    boss=form.cleaned_data.get('boss'),
                    keep_previous_assignment=form.cleaned_data.get('keep_previous_assignment', False),
                    actor=request.user,
                )
            except DomainError as exc:
                return JsonResponse({'success': False, 'message': exc.message, 'field': exc.field}, status=400)
            return JsonResponse({'success': True, 'message': message})
        return JsonResponse({'success': False, 'errors': form.errors}, status=400)


class LevelListView(LoginRequiredMixin, PermissionRequiredMixin, ListView):
    """Catálogo y administración de estratos jerárquicos institucionales."""
    model = OrganizationalLevel
    template_name = 'institution/level_list.html'
    context_object_name = 'levels'
    paginate_by = 10
    permission_required = 'institution.view_organizationallevel'

    def get_queryset(self):
        return get_levels_queryset(
            q=self.request.GET.get('q'),
            show_inactive=self.request.GET.get('show_inactive') == 'true',
            sort_field=self.request.GET.get('sort_field'),
            sort_dir=self.request.GET.get('sort_dir'),
        )

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        counts = get_level_counts()
        context['form'] = OrganizationalLevelForm()
        context.update(counts)
        return context

    def get(self, request, *args, **kwargs):
        if request.headers.get('x-requested-with') == 'XMLHttpRequest':
            page_obj = paginate_queryset(request, self.get_queryset(), per_page=self.paginate_by)
            counts = get_level_counts()
            html = render_to_string(
                'institution/partials/partial_level_table.html',
                {
                    'levels': page_obj.object_list,
                    'page_obj': page_obj,
                    'paginator': page_obj.paginator,
                    'form': OrganizationalLevelForm(),
                    **counts,
                },
                request=request,
            )
            return JsonResponse({'html': html, 'stats': counts})
        return super().get(request, *args, **kwargs)


class LevelCreateView(LoginRequiredMixin, PermissionRequiredMixin, CreateView):
    """Creación de un nuevo nivel jerárquico vía modal AJAX."""
    model = OrganizationalLevel
    form_class = OrganizationalLevelForm
    template_name = 'institution/modals/modal_level_form.html'
    permission_required = 'institution.add_organizationallevel'

    def post(self, request, *args, **kwargs):
        form = self.get_form()
        if form.is_valid():
            try:
                create_organizational_level(name=form.cleaned_data['name'], actor=request.user)
            except DomainError as exc:
                return JsonResponse({'success': False, 'message': exc.message, 'field': exc.field}, status=400)
            return JsonResponse({
                'success': True,
                'message': 'Nivel jerárquico creado.',
                'new_stats': build_level_stats_payload(),
            })
        return JsonResponse({'success': False, 'errors': form.errors}, status=400)


class LevelDetailView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Información en formato JSON de un nivel jerárquico."""
    permission_required = 'institution.view_organizationallevel'

    def get(self, request, pk):
        lvl = get_object_or_404(OrganizationalLevel, pk=pk)
        return JsonResponse({'success': True, 'data': {'name': lvl.name, 'level_order': lvl.level_order}})


class LevelUpdateView(LoginRequiredMixin, PermissionRequiredMixin, UpdateView):
    """Actualización de nivel jerárquico vía modal AJAX."""
    model = OrganizationalLevel
    form_class = OrganizationalLevelForm
    template_name = 'institution/modals/modal_level_form.html'
    permission_required = 'institution.change_organizationallevel'

    def post(self, request, *args, **kwargs):
        self.object = self.get_object()
        form = self.get_form()
        if form.is_valid():
            level = form.save(commit=False)
            if hasattr(level, 'updated_by'):
                level.updated_by = request.user
            level.save()
            invalidate_level_stats_cache()
            return JsonResponse({'success': True, 'message': 'Nivel actualizado correctamente.'})
        return JsonResponse({'success': False, 'errors': form.errors}, status=400)


@require_POST
@login_required
@permission_required('institution.change_organizationallevel', raise_exception=True)
def level_toggle_status(request, pk):
    """Activa o desactiva un nivel jerárquico previniendo colisiones de orden."""
    lvl = get_object_or_404(OrganizationalLevel, pk=pk)
    try:
        updated_lvl, stats_payload = toggle_level_status(level=lvl, actor=request.user)
        status_label = 'activado' if updated_lvl.is_active else 'desactivado'
        return JsonResponse({
            'success': True,
            'message': f'Nivel "{updated_lvl.name}" {status_label}.',
            'new_stats': stats_payload,
        })
    except DomainError as exc:
        return JsonResponse({'success': False, 'message': exc.message}, status=400)


@login_required
@permission_required('institution.view_organizationallevel', raise_exception=True)
def level_partial_table(request):
    """Renderiza exclusivamente la tabla de niveles para recarga AJAX."""
    qs = get_levels_queryset(show_inactive=request.GET.get('show_inactive') == 'true')
    page_obj = paginate_queryset(request, qs, per_page=10)
    html = render_to_string(
        'institution/partials/partial_level_table.html',
        {
            'levels': page_obj.object_list,
            'page_obj': page_obj,
            'paginator': page_obj.paginator,
        },
        request=request,
    )
    return HttpResponse(html)


class DeliverableCreateUpdateView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Crea o edita un entregable mediante modal AJAX."""
    template_name = 'institution/modals/modal_deliverable_form.html'
    permission_required = 'institution.change_administrativeunit'

    def get(self, request, unit_id, pk=None):
        instance = get_object_or_404(Deliverable, pk=pk, unit_id=unit_id) if pk else None
        form = DeliverableForm(instance=instance)
        return render(request, self.template_name, {
            'form': form,
            'unit_id': unit_id,
            'object': instance,
        })

    def post(self, request, unit_id, pk=None):
        instance = get_object_or_404(Deliverable, pk=pk, unit_id=unit_id) if pk else None
        form = DeliverableForm(request.POST, instance=instance)
        if form.is_valid():
            deliverable = form.save(commit=False)
            deliverable.unit_id = unit_id
            if hasattr(deliverable, 'updated_by'):
                deliverable.updated_by = request.user
            deliverable.save()
            return JsonResponse({'success': True, 'message': 'Entregable guardado correctamente.'})
        return JsonResponse({'success': False, 'errors': form.errors}, status=400)


@method_decorator(require_POST, name='dispatch')
class DeliverableDeleteView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Eliminación lógica (soft-delete) de un entregable vía AJAX."""
    permission_required = 'institution.change_administrativeunit'

    def post(self, request, pk):
        deliverable = get_object_or_404(Deliverable, pk=pk)
        soft_delete_deliverable(deliverable=deliverable, actor=request.user)
        return JsonResponse({'success': True, 'message': 'Entregable eliminado.'})


@login_required
@permission_required('institution.view_administrativeunit', raise_exception=True)
def deliverables_partial_table(request, unit_id):
    """Recarga atómica de la tabla parcial de entregables dentro del acordeón."""
    unit = get_object_or_404(AdministrativeUnit, pk=unit_id)
    deliverables = get_unit_deliverables(unit)
    return render(request, 'institution/partials/partial_deliverables_table.html', {
        'unit': unit,
        'deliverables': deliverables,
    })


@login_required
@permission_required('institution.view_administrativeunit', raise_exception=True)
def api_unit_deliverables(request, unit_id):
    """Endpoint JSON consolidado de entregables activos."""
    deliverables = list(
        get_unit_deliverables(AdministrativeUnit(pk=unit_id))
        .order_by('name')
        .values('id', 'name', 'description')
    )
    return JsonResponse({'success': True, 'data': deliverables})


class ParentOptionsJsonView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Provee la lista de unidades candidatas a ser padre según el estrato jerárquico."""
    permission_required = 'institution.view_administrativeunit'

    def get(self, request):
        level_id = request.GET.get('level_id')
        direct_parent_only = request.GET.get('direct_parent_only', 'false').lower() == 'true'
        if not level_id or not str(level_id).isdigit():
            return JsonResponse({'results': []})
        try:
            parents = get_parent_candidates(int(level_id), direct_parent_only=direct_parent_only)
            results = [{'id': p.id, 'text': f"{p.name} ➝ {p.level.name}"} for p in parents]
            return JsonResponse({'results': results})
        except OrganizationalLevel.DoesNotExist:
            return JsonResponse({'results': []})


class EmployeeSearchJsonView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Buscador asíncrono de funcionarios para componentes Select2."""
    permission_required = 'institution.view_administrativeunit'

    def get(self, request):
        term = (request.GET.get('q') or request.GET.get('term') or '').strip()
        try:
            page = max(int(request.GET.get('page', 1) or 1), 1)
        except (TypeError, ValueError):
            page = 1

        employees, has_more = search_active_employees(term=term, page=page, page_size=20)
        results = [
            {
                'id': str(emp.id),
                'text': f"{emp.person.last_name} {emp.person.first_name} ({emp.person.document_number})",
            }
            for emp in employees
        ]
        return JsonResponse({'results': results, 'pagination': {'more': has_more}})


@login_required
@permission_required('institution.view_administrativeunit', raise_exception=True)
def api_get_administrative_children(request):
    """Retorna subunidades directas o unidades raíz activas (formato dual array y Select2)."""
    parent_id = request.GET.get('parent_id')
    term = (request.GET.get('term') or '').strip()
    units = get_administrative_children_candidates(parent_id=parent_id, term=term)
    units_data = [
        {'id': u.id, 'name': u.name, 'has_children': u.children.filter(is_active=True).exists()}
        for u in units
    ]
    select2_results = [{'id': str(item['id']), 'text': item['name']} for item in units_data]
    return JsonResponse({'success': True, 'units': units_data, 'results': select2_results})


class GetNextCodeJsonView(LoginRequiredMixin, PermissionRequiredMixin, View):
    """Calcula el código numérico o correlativo sugerido para una nueva unidad administrativa."""
    permission_required = 'institution.add_administrativeunit'

    def get(self, request):
        parent_id = request.GET.get('parent_id')
        try:
            next_code, suggested_level_id = get_suggested_next_code(parent_id=parent_id)
            return JsonResponse({
                'success': True,
                'next_code': next_code,
                'suggested_level': suggested_level_id,
            })
        except AdministrativeUnit.DoesNotExist:
            return JsonResponse({'success': False, 'error': 'La unidad padre no existe.'}, status=404)


class OrganigramView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'institution.view_administrativeunit'
    template_name = 'institution/organigram.html'

    def get(self, request):
        return render(request, self.template_name, {
            'organigram': get_latest_organigram(),
            'form': OrganigramForm(),
        })

    def post(self, request):
        if not request.user.has_perm('institution.change_administrativeunit'):
            return render(request, '403.html', status=403)

        if 'image' not in request.FILES:
            return redirect('institution:organigram_view')

        instance = get_latest_organigram()
        form = OrganigramForm(request.POST, request.FILES, instance=instance)
        if form.is_valid():
            organigram = form.save(commit=False)
            organigram.updated_by = request.user
            organigram.save()
            return redirect('institution:organigram_view')

        return render(request, self.template_name, {
            'organigram': instance,
            'form': form,
        })


class RootLevelListView(LoginRequiredMixin, PermissionRequiredMixin, View):
    template_name = 'institution/root_level_list.html'
    permission_required = 'institution.view_administrativeunit'

    def get(self, request, pk=None):
        if pk:
            try:
                current_unit = get_unit_by_pk(pk)
            except AdministrativeUnit.DoesNotExist:
                raise Http404
            context = {
                'mode': 'detail',
                'current_unit': current_unit,
                'children': get_unit_detail_children(current_unit),
                'employees': get_unit_active_employees([current_unit.pk]),
            }
        else:
            units = get_root_active_units()
            context = {
                'mode': 'root',
                'units': units,
                'total_active': units.count(),
            }

        context['form'] = AdministrativeUnitForm()
        return render(request, self.template_name, context)


@login_required
@permission_required('institution.view_administrativeunit', raise_exception=True)
def export_unit_employees_excel(request, pk):
    """Genera y descarga el reporte Excel de funcionarios filtrados por tipo de vinculación."""
    unit = get_object_or_404(AdministrativeUnit, pk=pk)
    status_code = (request.GET.get('status') or 'TOTAL').upper()
    wb = build_unit_employees_workbook(unit, status_code=status_code)

    response = HttpResponse(
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    safe_name = unit.name.replace(' ', '_')
    response['Content-Disposition'] = f'attachment; filename="Empleados_{safe_name}_{status_code}.xlsx"'
    wb.save(response)
    return response
