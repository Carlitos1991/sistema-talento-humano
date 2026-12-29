"""
Módulo de Formularios Centrales y Utilidades Base (Core).
Provee el mixin fundamental `BaseFormMixin` para estandarizar clases CSS corporativas
y los formularios de validación del lado del servidor para el módulo Core.
"""
import re
from datetime import date

import unicodedata
from django import forms

from .models import Catalog, CatalogItem
from .models import Location, SystemConfiguration, User


# ==============================================================================
# 1. MIXIN BASE UNIVERSAL PARA FORMULARIOS
# ==============================================================================
class BaseFormMixin:
    """
    Mixin central que inyecta las clases CSS estándar de SIGETH en los widgets
    y suprime el atributo HTML5 `required` para delegar la validación al backend.
    """
    use_required_attribute = False

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if not self.is_bound and 'effective_date' in self.fields:
            instance = getattr(self, 'instance', None)
            current_effective = getattr(instance, 'effective_date', None) if instance else None
            self.initial['effective_date'] = (
                current_effective.strftime('%Y-%m-%d')
                if current_effective
                else date.today().strftime('%Y-%m-%d')
            )
        self.use_required_attribute = False
        for field in self.fields.values():
            field.widget.attrs.pop('required', None)
            existing_classes = field.widget.attrs.get('class', '').split()

            if isinstance(field.widget, forms.CheckboxInput):
                if 'form-check-input' not in existing_classes:
                    existing_classes.append('form-check-input')
            elif isinstance(field.widget, forms.Select):
                if 'form-control' not in existing_classes:
                    existing_classes.append('form-control')
                field.widget.attrs.setdefault('data-select2', 'true')
            else:
                if 'input-field' not in existing_classes:
                    existing_classes.append('input-field')

            field.widget.attrs['class'] = ' '.join(existing_classes).strip()


# ==============================================================================
# 2. PERFIL DE USUARIO
# ==============================================================================
class UserProfileForm(BaseFormMixin, forms.ModelForm):
    """Formulario para actualizar datos básicos del usuario y su ficha Person."""

    photo = forms.ImageField(
        required=False,
        widget=forms.FileInput(attrs={'class': 'form-control', 'accept': 'image/*'}),
    )
    document_number = forms.CharField(
        required=False,
        widget=forms.TextInput(attrs={'class': 'form-control', 'placeholder': 'Número de cédula o pasaporte'}),
    )

    class Meta:
        model = User
        fields = ['first_name', 'last_name', 'email']
        labels = {
            'first_name': 'Nombres',
            'last_name': 'Apellidos',
            'email': 'Correo Electrónico',
        }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields['first_name'].widget.attrs['data-uppercase'] = 'true'
        self.fields['last_name'].widget.attrs['data-uppercase'] = 'true'
        person = getattr(self.instance, 'person', None) if self.instance else None
        if person:
            self.fields['document_number'].initial = person.document_number
            self.fields['photo'].initial = person.photo


# ==============================================================================
# 3. CATÁLOGOS DEL SISTEMA
# ==============================================================================
def generate_catalog_code(name: str) -> str:
    """Convierte un nombre en código institucional en MAYÚSCULAS_CON_GUIONES_BAJOS."""
    normalized = unicodedata.normalize('NFKD', name or '').encode('ascii', 'ignore').decode('ascii')
    cleaned = re.sub(r'[^A-Za-z0-9]+', '_', normalized.strip().upper())
    return cleaned.strip('_')


class CatalogForm(BaseFormMixin, forms.ModelForm):
    """Formulario de validación para cabeceras de catálogos paramétricos."""

    class Meta:
        model = Catalog
        fields = ['name', 'is_active']
        widgets = {
            'name': forms.TextInput(attrs={'placeholder': 'EJ: BANCOS'}),
        }
        labels = {
            'name': 'Nombre del Catálogo',
            'is_active': 'Activo',
        }

    def clean_name(self):
        name = (self.cleaned_data.get('name') or '').strip().upper()
        if not name:
            raise forms.ValidationError('El nombre del catálogo es obligatorio.')

        qs = Catalog.objects.filter(name__iexact=name)
        if self.instance and self.instance.pk:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise forms.ValidationError('Ya existe un catálogo con este nombre.')

        if not (self.instance and self.instance.pk):
            generated_code = generate_catalog_code(name)
            if not generated_code:
                raise forms.ValidationError('El nombre debe contener letras o números válidos.')
            if Catalog.objects.filter(code__iexact=generated_code).exists():
                raise forms.ValidationError(
                    f'Ya existe un catálogo con el código generado "{generated_code}".'
                )
            self.cleaned_data['generated_code'] = generated_code

        return name


class CatalogItemForm(BaseFormMixin, forms.ModelForm):
    """Formulario de validación para ítems pertenecientes a un catálogo."""

    class Meta:
        model = CatalogItem
        fields = ['name', 'is_active']
        widgets = {
            'name': forms.TextInput(attrs={'placeholder': 'EJ: CÉDULA DE CIUDADANÍA'}),
        }
        labels = {
            'name': 'Nombre / Etiqueta',
            'is_active': 'Activo',
        }

    def __init__(self, *args, catalog=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.catalog = catalog or getattr(self.instance, 'catalog', None)

    def clean_name(self):
        name = (self.cleaned_data.get('name') or '').strip().upper()
        if not name:
            raise forms.ValidationError('El nombre del ítem es obligatorio.')

        if self.catalog:
            qs = CatalogItem.objects.filter(catalog=self.catalog, name__iexact=name)
            if self.instance and self.instance.pk:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise forms.ValidationError('Ya existe un ítem con este nombre en el catálogo.')

            if not (self.instance and self.instance.pk):
                generated_code = generate_catalog_code(name)
                if not generated_code:
                    raise forms.ValidationError('El nombre debe contener letras o números válidos.')
                if CatalogItem.objects.filter(catalog=self.catalog, code__iexact=generated_code).exists():
                    raise forms.ValidationError(
                        f'Ya existe un ítem con el código generado "{generated_code}" en este catálogo.'
                    )
                self.cleaned_data['generated_code'] = generated_code

        return name


# ==============================================================================
# 4. UBICACIONES GEOGRÁFICAS (DPA)
# ==============================================================================
class LocationForm(BaseFormMixin, forms.ModelForm):
    """Formulario de validación para jerarquías geográficas (País, Provincia, Ciudad, Parroquia)."""

    class Meta:
        model = Location
        fields = ['name', 'level', 'parent', 'is_active']
        widgets = {
            'name': forms.TextInput(attrs={'placeholder': 'EJ: LOJA'}),
            'level': forms.HiddenInput(),
            'parent': forms.Select(),
        }
        labels = {
            'name': 'Nombre de la Ubicación',
            'level': 'Nivel Jerárquico',
            'parent': 'Depende de (Ubicación Padre)',
            'is_active': 'Activo',
        }

    def __init__(self, *args, target_level: int | None = None, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields['level'].required = False
        self.fields['parent'].required = False

        if self.instance and self.instance.pk:
            effective_level = self.instance.level
        else:
            effective_level = target_level or int(self.data.get('level') or self.initial.get('level') or 1)

        if effective_level > 1:
            self.fields['parent'].queryset = Location.objects.filter(
                level=effective_level - 1,
                is_active=True,
            ).order_by('name')
        else:
            self.fields['parent'].queryset = Location.objects.none()

    def clean_name(self):
        name = (self.cleaned_data.get('name') or '').strip().upper()
        if not name:
            raise forms.ValidationError('El nombre de la ubicación es obligatorio.')
        return name

    def clean(self):
        cleaned_data = super().clean()
        name = cleaned_data.get('name')

        if self.instance and self.instance.pk:
            level = self.instance.level
            parent = self.instance.parent
            cleaned_data['level'] = level
            cleaned_data['parent'] = parent
        else:
            try:
                level = int(cleaned_data.get('level') or 1)
            except (TypeError, ValueError):
                level = 1

            parent = cleaned_data.get('parent')
            if parent:
                level = min(parent.level + 1, 4)
            elif level > 1:
                parent_labels = {2: 'un País', 3: 'una Provincia', 4: 'una Ciudad'}
                self.add_error('parent', f'Debe seleccionar {parent_labels.get(level, "una ubicación padre")}.')

            cleaned_data['level'] = level
            cleaned_data['parent'] = parent

        if name and not self.errors.get('parent'):
            qs_dup = Location.objects.filter(name__iexact=name, level=level, parent=parent)
            if self.instance and self.instance.pk:
                qs_dup = qs_dup.exclude(pk=self.instance.pk)
            if qs_dup.exists():
                self.add_error('name', f'Ya existe una ubicación con el nombre "{name}" en este nivel.')

        return cleaned_data


# ==============================================================================
# 5. CONFIGURACIÓN INSTITUCIONAL Y MEMBRETES
# ==============================================================================
class SystemConfigurationSetupForm(BaseFormMixin, forms.ModelForm):
    """Formulario integral de parámetros institucionales, autoridades e identidad gráfica."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if not self.is_bound and not getattr(self.instance, 'pk', None):
            self.initial['effective_date'] = date.today().strftime('%Y-%m-%d')

        for upper_field in (
                'institution_name',
                'city',
                'max_authority_name',
                'max_authority_position',
                'talento_humano_authority_name',
                'talento_humano_authority_position',
        ):
            if upper_field in self.fields:
                self.fields[upper_field].widget.attrs['data-uppercase'] = 'true'

    class Meta:
        model = SystemConfiguration
        fields = [
            'institution_name',
            'city',
            'institution_ruc',
            'institution_address',
            'institution_phone',
            'institution_email',
            'max_authority_name',
            'max_authority_position',
            'talento_humano_authority_name',
            'talento_humano_authority_position',
            'sanction_green_days',
            'sanction_yellow_days',
            'effective_date',
            'logo',
            'login_logo',
            'watermark',
            'letterhead',
            'primary_color',
            'secondary_color',
            'sidebar_bg_color',
        ]
        widgets = {
            'institution_name': forms.TextInput(
                attrs={'placeholder': 'Ej: GOBIERNO AUTÓNOMO DESCENTRALIZADO MUNICIPAL'}),
            'city': forms.TextInput(attrs={'placeholder': 'Ej: Loja'}),
            'institution_ruc': forms.TextInput(attrs={'placeholder': '1160000240001', 'maxlength': '13'}),
            'institution_address': forms.TextInput(attrs={'placeholder': 'Dirección física principal'}),
            'institution_phone': forms.TextInput(attrs={'placeholder': 'PBX / Conmutador'}),
            'institution_email': forms.EmailInput(attrs={'placeholder': 'contacto@municipiodeloja.gob.ec'}),
            'max_authority_name': forms.TextInput(attrs={'placeholder': 'Nombres y Apellidos de la Máxima Autoridad'}),
            'max_authority_position': forms.TextInput(attrs={'placeholder': 'Ej: ALCALDE DEL CANTÓN'}),
            'talento_humano_authority_name': forms.TextInput(attrs={'placeholder': 'Director/a de Talento Humano'}),
            'talento_humano_authority_position': forms.TextInput(
                attrs={'placeholder': 'Ej: DIRECTOR DE TALENTO HUMANO'}),
            'effective_date': forms.DateInput(attrs={'type': 'date'}),
            'logo': forms.FileInput(attrs={'class': 'form-control', 'accept': '.png,.jpg,.jpeg,.webp'}),
            'login_logo': forms.FileInput(attrs={'class': 'form-control', 'accept': '.png,.jpg,.jpeg,.webp'}),
            'watermark': forms.FileInput(attrs={'class': 'form-control', 'accept': '.png,.jpg,.jpeg,.webp,.svg'}),
            'letterhead': forms.FileInput(attrs={'class': 'form-control', 'accept': '.png,.jpg,.jpeg,.webp'}),
            'sanction_green_days': forms.NumberInput(attrs={'min': '0', 'placeholder': 'Días límite alerta verde'}),
            'sanction_yellow_days': forms.NumberInput(attrs={'min': '0', 'placeholder': 'Días límite alerta amarilla'}),
            'primary_color': forms.TextInput(
                attrs={'type': 'color', 'data-color-target': 'primary_color', 'data-color-format': 'picker'}),
            'secondary_color': forms.TextInput(
                attrs={'type': 'color', 'data-color-target': 'secondary_color', 'data-color-format': 'picker'}),
            'sidebar_bg_color': forms.TextInput(
                attrs={'type': 'color', 'data-color-target': 'sidebar_bg_color', 'data-color-format': 'picker'}),
        }

    def clean_institution_ruc(self):
        ruc = (self.cleaned_data.get('institution_ruc') or '').strip()
        if not ruc:
            raise forms.ValidationError('El RUC institucional es obligatorio.')
        if not ruc.isdigit() or len(ruc) != 13 or not ruc.endswith('001'):
            raise forms.ValidationError('Ingrese un RUC ecuatoriano válido de 13 dígitos terminado en 001.')
        return ruc

    def clean(self):
        cleaned_data = super().clean()
        green_days = cleaned_data.get('sanction_green_days')
        yellow_days = cleaned_data.get('sanction_yellow_days')

        if green_days is not None and yellow_days is not None and yellow_days <= green_days:
            self.add_error(
                'sanction_yellow_days',
                'Los días de alerta amarilla deben ser mayores a los días del semáforo verde.',
            )
        return cleaned_data
