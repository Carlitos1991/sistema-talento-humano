"""
Controladores HTTP del módulo Core.
Implementa el patrón Thin Views delegando lógica de negocio a `services.py`
y validación de datos a `forms.py`.
"""
import logging
from urllib.parse import urlencode

from django.contrib import messages
from django.contrib.auth import update_session_auth_hash, views as auth_views
from django.contrib.auth.decorators import login_required, permission_required
from django.contrib.auth.mixins import LoginRequiredMixin, PermissionRequiredMixin
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.views import LoginView
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.template.loader import render_to_string
from django.urls import reverse, reverse_lazy
from django.views.decorators.http import require_POST
from django.views.generic import ListView, TemplateView, UpdateView, View

from .exceptions import DomainError
from .forms import (
    CatalogForm,
    CatalogItemForm,
    LocationForm,
    SystemConfigurationSetupForm,
    SystemLetterheadForm,
    UserProfileForm,
)
from .models import Catalog, CatalogItem, Location, User
from .selectors import (
    get_active_locations_by_parent,
    get_catalog_items,
    get_catalogs_queryset,
    get_latest_system_configuration,
    get_location_stats,
    get_locations_queryset, get_location_by_id
)
from .services import (
    AuthService,
    CatalogService,
    DashboardService,
    LocationService,
    ProfileService,
    SystemConfigurationService,
)

logger = logging.getLogger(__name__)


# =====================================================================
# 1. AUTENTICACIÓN Y CUENTAS
# =====================================================================
class CustomLoginView(LoginView):
    template_name = 'core/login.html'
    redirect_authenticated_user = True

    def form_valid(self, form):
        user_obj = form.get_user()
        if getattr(user_obj, 'last_login', None) is None:
            self.request.session['force_change_on_login'] = True

        response = super().form_valid(form)
        plain_password = form.cleaned_data.get('password')
        AuthService.handle_post_login(self.request.session.session_key, self.request.user, plain_password)
        return response

    def get_success_url(self):
        return self.get_redirect_url() or reverse_lazy('core:dashboard')

    def form_invalid(self, form):
        messages.error(self.request, 'Credenciales incorrectas. Intente nuevamente.')
        context = self.get_context_data(
            form=form,
            username=(self.request.POST.get('username') or '').strip(),
        )
        return self.render_to_response(context)


class CustomLogoutView(auth_views.LogoutView):
    def get_next_page(self):
        next_url = self.request.POST.get(self.redirect_field_name) or self.request.GET.get(self.redirect_field_name)
        if next_url:
            return f"{reverse('core:login')}?{urlencode({self.redirect_field_name: next_url})}"
        return reverse_lazy('core:login')


class ForgotPasswordView(TemplateView):
    template_name = 'core/forgot_password.html'

    def post(self, request, *args, **kwargs):
        identifier = (request.POST.get('identificador') or '').strip()
        birth_date_raw = (request.POST.get('birth_date') or '').strip()

        if not identifier or not birth_date_raw:
            return JsonResponse({
                'ok': False,
                'status': 'error',
                'message': 'Debe ingresar su usuario o correo y la fecha de nacimiento.',
            }, status=400)

        try:
            result = AuthService.request_password_recovery(
                identifier=identifier,
                birth_date_raw=birth_date_raw,
                login_redirect_url=request.build_absolute_uri(reverse('core:login')),
                reset_url_builder=lambda token: request.build_absolute_uri(
                    reverse('core:local_password_reset', kwargs={'token': token})
                ),
            )
            return JsonResponse(result)
        except DomainError as exc:
            return JsonResponse({'ok': False, 'status': 'error', 'message': str(exc)}, status=400)


class LocalPasswordResetView(View):
    template_name = 'core/local_password_reset.html'

    def get(self, request, token):
        user = AuthService.validate_local_reset_token(token)
        if user is None:
            return render(
                request,
                self.template_name,
                {'invalid_token': True, 'error': 'El enlace no es válido o ya expiró.'},
                status=400,
            )
        return render(request, self.template_name, {'token': token})

    def post(self, request, token):
        user = AuthService.validate_local_reset_token(token)
        if user is None:
            return render(
                request,
                self.template_name,
                {'invalid_token': True, 'error': 'El enlace no es válido o ya expiró.'},
                status=400,
            )

        password = request.POST.get('password') or ''
        confirm_password = request.POST.get('confirm_password') or ''
        if password != confirm_password:
            return render(
                request,
                self.template_name,
                {'token': token, 'error': 'Las contraseñas no coinciden.'},
                status=400,
            )

        try:
            validate_password(password, user)
        except Exception as exc:
            return render(
                request,
                self.template_name,
                {'token': token, 'error': ' '.join(exc.messages)},
                status=400,
            )

        try:
            AuthService.apply_local_password_reset(user, password)
            return render(request, self.template_name, {'completed': True})
        except Exception:
            logger.exception("[AUTH][RESET] Error aplicando restablecimiento local para user_id=%s", user.pk)
            return render(
                request,
                self.template_name,
                {'token': token, 'error': 'No se pudo actualizar la contraseña. Intente nuevamente más tarde.'},
                status=503,
            )


class ChangePasswordView(LoginRequiredMixin, View):
    def post(self, request):
        new_password = request.POST.get('new_password')
        confirm_password = request.POST.get('confirm_password')

        if not new_password or new_password != confirm_password:
            return JsonResponse({'success': False, 'message': 'Las contraseñas no coinciden.'}, status=400)

        if len(new_password) < 8:
            return JsonResponse({'success': False, 'message': 'La contraseña debe tener al menos 8 caracteres.'},
                                status=400)

        success, message, status_code = AuthService.change_authenticated_password(request.user, new_password)
        if not success:
            return JsonResponse({'success': False, 'message': message}, status=status_code)

        update_session_auth_hash(request, request.user)
        if 'force_change_on_login' in request.session:
            del request.session['force_change_on_login']

        return JsonResponse({'success': True, 'message': message})


class SyncKeycloakPasswordView(LoginRequiredMixin, View):
    """Retira el indicador de cambio obligatorio tras confirmar vinculación institucional."""

    def post(self, request):
        if 'force_change_on_login' in request.session:
            del request.session['force_change_on_login']
            request.session.modified = True

        messages.success(request, 'Cuenta vinculada exitosamente con el sistema institucional.')
        return redirect('core:dashboard')


class CreateUserFromLoginView(TemplateView):
    template_name = 'core/create_user_from_login.html'

    def post(self, request, *args, **kwargs):
        document_number = (request.POST.get('cedula') or '').strip()
        if not document_number:
            return JsonResponse({'ok': False, 'status': 'error', 'message': 'Debe ingresar la cédula para continuar.'},
                                status=400)

        try:
            result = AuthService.self_register_employee(
                document_number=document_number,
                login_redirect_url=request.build_absolute_uri(reverse('core:login')),
                reset_url_builder=lambda token: request.build_absolute_uri(
                    reverse('core:local_password_reset', kwargs={'token': token})
                ),
            )
            return JsonResponse(result)
        except DomainError as exc:
            return JsonResponse({'ok': False, 'status': 'error', 'message': str(exc)}, status=400)


# =====================================================================
# 2. PANEL PRINCIPAL (DASHBOARD) Y PERFIL
# =====================================================================
class DashboardView(LoginRequiredMixin, TemplateView):
    template_name = 'core/dashboard.html'

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        force_boss_view = self.request.GET.get('view') == 'jefe'
        context.update(DashboardService.build_dashboard_context(self.request.user, force_boss_view))
        return context


class ProfileView(LoginRequiredMixin, UpdateView):
    model = User
    form_class = UserProfileForm
    template_name = 'core/profile.html'
    success_url = reverse_lazy('core:profile')

    def get_object(self):
        return self.request.user

    def form_valid(self, form):
        try:
            ProfileService.update_user_profile(self.request.user, form.cleaned_data)
        except DomainError as exc:
            form.add_error(None, str(exc))
            return self.form_invalid(form)
        messages.success(self.request, '¡Tu perfil ha sido actualizado correctamente!')
        return redirect(self.get_success_url())


# =====================================================================
# 3. GESTIÓN DE CATÁLOGOS E ÍTEMS
# =====================================================================
class CatalogListView(LoginRequiredMixin, PermissionRequiredMixin, ListView):
    model = Catalog
    template_name = 'core/catalogs/catalog_list.html'
    context_object_name = 'catalogs'
    permission_required = 'core.view_catalog'
    paginate_by = 12

    def get_queryset(self):
        show_inactive = self.request.GET.get('show_inactive', '').lower() == 'true'
        return get_catalogs_queryset(
            query=self.request.GET.get('q', ''),
            show_inactive=show_inactive,
            sort_field=self.request.GET.get('sort_field', 'name'),
            sort_dir=self.request.GET.get('sort_dir', 'asc'),
        )

    def render_to_response(self, context, **response_kwargs):
        if self.request.headers.get('x-requested-with') == 'XMLHttpRequest':
            html = render_to_string(
                'core/catalogs/partials/partial_catalog_table.html',
                context,
                request=self.request,
            )
            return JsonResponse({'ok': True, 'html': html})
        return super().render_to_response(context, **response_kwargs)


class CatalogModalFormView(LoginRequiredMixin, PermissionRequiredMixin, View):
    def get_permission_required(self):
        if self.kwargs.get('pk'):
            return ('core.change_catalog',)
        return ('core.add_catalog',)

    def get(self, request, pk=None):
        if pk:
            catalog = get_object_or_404(Catalog, pk=pk)
            is_edit = True
            action_url = reverse('core:catalog_update', args=[pk])
        else:
            catalog = None
            is_edit = False
            action_url = reverse('core:catalog_create')

        html = render_to_string(
            'core/catalogs/modals/modal_catalog_form.html',
            {'catalog': catalog, 'is_edit': is_edit, 'action_url': action_url},
            request=request,
        )
        return HttpResponse(html)


class CatalogCreateView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.add_catalog'

    def post(self, request):
        form = CatalogForm(request.POST)
        if not form.is_valid():
            return JsonResponse({'ok': False, 'success': False, 'errors': form.errors}, status=400)

        try:
            CatalogService.create_catalog(form.cleaned_data, request.user)
            return JsonResponse({'ok': True, 'success': True, 'message': 'Catálogo creado exitosamente.'})
        except DomainError as exc:
            return JsonResponse({'ok': False, 'success': False, 'message': str(exc)}, status=400)


class CatalogUpdateView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.change_catalog'

    def post(self, request, pk):
        catalog = get_object_or_404(Catalog, pk=pk)
        form = CatalogForm(request.POST, instance=catalog)
        if not form.is_valid():
            return JsonResponse({'ok': False, 'success': False, 'errors': form.errors}, status=400)

        try:
            CatalogService.update_catalog(catalog, form.cleaned_data, request.user)
            return JsonResponse({'ok': True, 'success': True, 'message': 'Catálogo actualizado exitosamente.'})
        except DomainError as exc:
            return JsonResponse({'ok': False, 'success': False, 'message': str(exc)}, status=400)


class CatalogToggleStatusView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.change_catalog'

    def post(self, request, pk):
        instance = get_object_or_404(Catalog, pk=pk)
        updated = CatalogService.toggle_catalog_status(instance, request.user)
        return JsonResponse({
            'ok': True,
            'success': True,
            'message': f'Estado del catálogo actualizado a {"Activo" if updated.is_active else "Inactivo"}.',
        })


class CatalogItemListModalView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.view_catalogitem'

    def get(self, request, catalog_id):
        catalog = get_object_or_404(Catalog, pk=catalog_id)
        items = get_catalog_items(catalog)
        html = render_to_string(
            'core/catalogs/modals/modal_item_list.html',
            {'catalog': catalog, 'items': items},
            request=request,
        )
        return HttpResponse(html)


class CatalogItemModalFormView(LoginRequiredMixin, PermissionRequiredMixin, View):
    def get_permission_required(self):
        if self.kwargs.get('pk'):
            return ('core.change_catalogitem',)
        return ('core.add_catalogitem',)

    def get(self, request, catalog_id, pk=None):
        catalog = get_object_or_404(Catalog, pk=catalog_id)
        if pk:
            item = get_object_or_404(CatalogItem, pk=pk, catalog=catalog)
            is_edit = True
            action_url = reverse('core:catalog_item_update', args=[item.id])
        else:
            item = None
            is_edit = False
            action_url = reverse('core:catalog_item_create', args=[catalog.id])

        html = render_to_string(
            'core/catalogs/modals/modal_item_form.html',
            {'catalog': catalog, 'item': item, 'is_edit': is_edit, 'action_url': action_url},
            request=request,
        )
        return HttpResponse(html)


class CatalogItemCreateView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.add_catalogitem'

    def post(self, request, catalog_id):
        catalog = get_object_or_404(Catalog, pk=catalog_id)
        form = CatalogItemForm(request.POST, catalog=catalog)
        if not form.is_valid():
            return JsonResponse({'ok': False, 'success': False, 'errors': form.errors}, status=400)

        try:
            CatalogService.create_catalog_item(catalog, form.cleaned_data, request.user)
            return JsonResponse({'ok': True, 'success': True, 'message': 'Ítem registrado exitosamente.'})
        except DomainError as exc:
            return JsonResponse({'ok': False, 'success': False, 'message': str(exc)}, status=400)


class CatalogItemUpdateView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.change_catalogitem'

    def post(self, request, pk):
        item = get_object_or_404(CatalogItem, pk=pk)
        form = CatalogItemForm(request.POST, instance=item)
        if not form.is_valid():
            return JsonResponse({'ok': False, 'success': False, 'errors': form.errors}, status=400)

        try:
            CatalogService.update_catalog_item(item, form.cleaned_data, request.user)
            return JsonResponse({'ok': True, 'success': True, 'message': 'Ítem actualizado exitosamente.'})
        except DomainError as exc:
            return JsonResponse({'ok': False, 'success': False, 'message': str(exc)}, status=400)


class CatalogItemToggleStatusView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.change_catalogitem'

    def post(self, request, pk):
        item = get_object_or_404(CatalogItem, pk=pk)
        updated = CatalogService.toggle_catalog_item_status(item, request.user)
        return JsonResponse({
            'ok': True,
            'success': True,
            'message': f'Estado del ítem actualizado a {"Activo" if updated.is_active else "Inactivo"}.',
        })


# =====================================================================
# 4. UBICACIONES GEOGRÁFICAS (LOCATIONS)
# =====================================================================
class LocationListView(LoginRequiredMixin, PermissionRequiredMixin, ListView):
    model = Location
    template_name = 'core/locations/location_list.html'
    context_object_name = 'locations'
    permission_required = 'core.view_location'
    paginate_by = 12

    def get_queryset(self):
        show_inactive = self.request.GET.get('show_inactive', '').lower() == 'true'
        return get_locations_queryset(
            level=self.request.GET.get('level'),
            parent_id=self.request.GET.get('parent_id'),
            query=self.request.GET.get('q', ''),
            show_inactive=show_inactive,
            sort_field=self.request.GET.get('sort_field', 'name'),
            sort_dir=self.request.GET.get('sort_dir', 'asc'),
        )

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        context.update(get_location_stats())

        parent_id = self.request.GET.get('parent_id')
        level = self.request.GET.get('level')
        current_display_level = '1'
        active_parent_id = ''

        if parent_id and str(parent_id).isdigit():
            parent = get_location_by_id(parent_id)
            if parent:
                current_display_level = str(min(parent.level + 1, 4))
                active_parent_id = str(parent.id)
        elif level and level != 'all' and str(level).isdigit():
            current_display_level = str(level)
        context['current_sort_field'] = self.request.GET.get('sort_field', 'name')
        context['current_sort_dir'] = self.request.GET.get('sort_dir', 'asc')
        context['current_display_level'] = current_display_level
        context['active_parent_id'] = active_parent_id
        return context

    def render_to_response(self, context, **response_kwargs):
        if self.request.headers.get('x-requested-with') == 'XMLHttpRequest':
            html = render_to_string(
                'core/locations/partials/partial_location_table.html',
                context,
                request=self.request,
            )
            return JsonResponse({
                'ok': True,
                'html': html,
                'current_display_level': context.get('current_display_level', '1'),
                'active_parent_id': context.get('active_parent_id', ''),
                'stats': get_location_stats(),
            })
        return super().render_to_response(context, **response_kwargs)


class LocationCreateView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.add_location'
    template_name = 'core/locations/modals/modal_location_form.html'

    def get(self, request, *args, **kwargs):
        parent_id = request.GET.get('parent_id')
        level_param = request.GET.get('level')
        parent_obj = None
        current_level = 1

        level_map = {1: 'País', 2: 'Provincia', 3: 'Ciudad', 4: 'Parroquia'}
        new_title_map = {
            1: 'Nuevo País',
            2: 'Nueva Provincia',
            3: 'Nueva Ciudad',
            4: 'Nueva Parroquia',
        }
        parent_label_map = {
            2: 'País',
            3: 'Provincia',
            4: 'Ciudad',
        }

        if parent_id and parent_id != 'null' and str(parent_id).isdigit():
            parent_obj = get_location_by_id(parent_id)
            if parent_obj:
                current_level = min(parent_obj.level + 1, 4)
        elif level_param and str(level_param).isdigit():
            current_level = max(1, min(int(level_param), 4))

        require_parent_select = current_level > 1 and parent_obj is None
        parent_options = (
            Location.objects.filter(level=current_level - 1, is_active=True).order_by('name')
            if require_parent_select
            else Location.objects.none()
        )

        modal_title = new_title_map.get(current_level, 'Nueva Ubicación')
        if parent_obj:
            modal_title += f' en {parent_obj.name}'

        context = {
            'action_url': reverse('core:location_create'),
            'is_edit': False,
            'current_level': current_level,
            'level_label': level_map.get(current_level, 'Ubicación'),
            'parent_id': parent_obj.id if parent_obj else '',
            'parent_name': parent_obj.name if parent_obj else '- Raíz -',
            'require_parent_select': require_parent_select,
            'parent_select_label': parent_label_map.get(current_level, 'Ubicación Padre'),
            'parent_options': parent_options,
            'modal_title': modal_title,
        }
        return HttpResponse(render_to_string(self.template_name, context, request=request))

    def post(self, request, *args, **kwargs):
        form = LocationForm(request.POST)
        if not form.is_valid():
            return JsonResponse({'ok': False, 'success': False, 'errors': form.errors}, status=400)

        try:
            LocationService.create_location(form.cleaned_data, request.user)
            return JsonResponse({
                'ok': True,
                'success': True,
                'message': 'Ubicación registrada exitosamente.',
                'new_stats': get_location_stats(),
            })
        except DomainError as exc:
            return JsonResponse({'ok': False, 'success': False, 'message': str(exc)}, status=400)


class LocationUpdateView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.change_location'
    template_name = 'core/locations/modals/modal_location_form.html'

    def get(self, request, pk, *args, **kwargs):
        location = get_object_or_404(Location, pk=pk)
        level_map = {1: 'País', 2: 'Provincia', 3: 'Ciudad', 4: 'Parroquia'}

        context = {
            'location': location,
            'action_url': reverse('core:location_update', args=[location.id]),
            'is_edit': True,
            'current_level': location.level,
            'level_label': level_map.get(location.level, 'Ubicación'),
            'parent_id': location.parent_id or '',
            'parent_name': location.parent.name if location.parent else '- Raíz -',
            'require_parent_select': False,
            'modal_title': f'Editar {level_map.get(location.level, "Ubicación")}: {location.name}',
        }
        return HttpResponse(render_to_string(self.template_name, context, request=request))

    def post(self, request, pk, *args, **kwargs):
        location = get_object_or_404(Location, pk=pk)
        form = LocationForm(request.POST, instance=location)
        if not form.is_valid():
            return JsonResponse({'ok': False, 'success': False, 'errors': form.errors}, status=400)

        try:
            LocationService.update_location(location, form.cleaned_data, request.user)
            return JsonResponse({
                'ok': True,
                'success': True,
                'message': 'Ubicación actualizada exitosamente.',
                'new_stats': get_location_stats(),
            })
        except DomainError as exc:
            return JsonResponse({'ok': False, 'success': False, 'message': str(exc)}, status=400)


@login_required
@require_POST
@permission_required('core.change_location', raise_exception=True)
def location_toggle_status(request, pk):
    """Alterna el estado activo/inactivo de una ubicación geográfica y sus descendientes."""
    location = get_object_or_404(Location, pk=pk)
    updated = LocationService.toggle_location_cascade(location, request.user)

    status_label = 'activada' if updated.is_active else 'desactivada'
    return JsonResponse({
        'ok': True,
        'success': True,
        'message': f'La ubicación "{updated.name}" ha sido {status_label} correctamente.',
        'new_stats': get_location_stats(),
    })


class LocationCascadeOptionsView(LoginRequiredMixin, View):
    """Retorna opciones de ubicaciones activas para selectores Select2 en cascada."""

    def get(self, request, *args, **kwargs):
        qs = get_active_locations_by_parent(request.GET.get('parent_id'))
        data = [{'id': loc.id, 'name': loc.name} for loc in qs]
        return JsonResponse({'ok': True, 'success': True, 'data': data})


# =====================================================================
# 5. CONFIGURACIÓN DEL SISTEMA Y HOJA MEMBRETADA
# =====================================================================
class SystemLetterheadView(LoginRequiredMixin, PermissionRequiredMixin, View):
    permission_required = 'core.view_systemconfiguration'
    template_name = 'core/system_letterhead.html'

    def get(self, request):
        configuration = get_latest_system_configuration()
        return render(request, self.template_name, {
            'form': SystemLetterheadForm(instance=configuration),
            'config_form': SystemConfigurationSetupForm(instance=configuration),
            'configuration': configuration,
        })

    def post(self, request):
        if not request.user.has_perm('core.change_systemconfiguration'):
            messages.error(request, 'No tiene permisos para modificar la hoja membretada.')
            return redirect('core:system_letterhead')

        configuration = get_latest_system_configuration()
        action_type = request.POST.get('action_type', 'letterhead')

        if action_type == 'setup':
            config_form = SystemConfigurationSetupForm(request.POST, request.FILES, instance=configuration)
            form = SystemLetterheadForm(instance=configuration)
            if config_form.is_valid():
                try:
                    SystemConfigurationService.save_general_setup(config_form, request.user)
                    messages.success(request, 'Configuración general guardada correctamente.')
                    return redirect('core:system_letterhead')
                except DomainError as exc:
                    config_form.add_error(None, str(exc))

            return render(request, self.template_name, {
                'form': form,
                'config_form': config_form,
                'configuration': configuration,
            })

        form = SystemLetterheadForm(request.POST, request.FILES, instance=configuration)
        if form.is_valid():
            try:
                SystemConfigurationService.save_letterhead(form, request.user)
                messages.success(request, 'Hoja membretada actualizada correctamente.')
                return redirect('core:system_letterhead')
            except DomainError as exc:
                messages.error(request, str(exc))

        return render(request, self.template_name, {
            'form': form,
            'config_form': SystemConfigurationSetupForm(instance=configuration),
            'configuration': configuration,
        })


# =====================================================================
# 6. MANEJADORES DE ERROR HTTP
# =====================================================================
def custom_page_not_found(request, exception=None):
    return render(request, '404.html', status=404)


def custom_permission_denied(request, exception=None):
    return render(request, '403.html', status=403)


def custom_server_error(request, exception=None):
    return render(request, '500.html', status=500)
