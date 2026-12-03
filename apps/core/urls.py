from django.urls import include, path
from . import views

app_name = 'core'

urlpatterns = [
    # 1. Autenticación y Cuentas
    path('login/', views.CustomLoginView.as_view(), name='login'),
    path('forgot-password/', views.ForgotPasswordView.as_view(), name='forgot_password'),
    path('reset-password/<str:token>/', views.LocalPasswordResetView.as_view(), name='local_password_reset'),
    path('change-password/', views.ChangePasswordView.as_view(), name='change_password'),
    path('sync-keycloak-password/', views.SyncKeycloakPasswordView.as_view(), name='sync_keycloak_password'),
    path('create-user/', views.CreateUserFromLoginView.as_view(), name='create_user_from_login'),
    path('oidc/', include('mozilla_django_oidc.urls')),
    path('logout/', views.CustomLogoutView.as_view(), name='logout'),

    # 2. Panel Principal y Perfil
    path('', views.DashboardView.as_view(), name='dashboard'),
    path('profile/', views.ProfileView.as_view(), name='profile'),

    # 3. Gestión de Catálogos
    path('catalogs/', views.CatalogListView.as_view(), name='catalog_list'),
    path('catalogs/modal/form/', views.CatalogModalFormView.as_view(), name='catalog_modal_create'),
    path('catalogs/modal/form/<int:pk>/', views.CatalogModalFormView.as_view(), name='catalog_modal_update'),
    path('catalogs/create/', views.CatalogCreateView.as_view(), name='catalog_create'),
    path('catalogs/update/<int:pk>/', views.CatalogUpdateView.as_view(), name='catalog_update'),
    path('catalogs/toggle/<int:pk>/', views.CatalogToggleStatusView.as_view(), name='catalog_toggle'),

    # 4. Gestión de Ítems de Catálogos
    path('catalogs/<int:catalog_id>/items/modal/', views.CatalogItemListModalView.as_view(),
         name='catalog_items_modal_list'),
    path('catalogs/<int:catalog_id>/items/form/', views.CatalogItemModalFormView.as_view(),
         name='catalog_item_modal_create'),
    path('catalogs/<int:catalog_id>/items/form/<int:pk>/', views.CatalogItemModalFormView.as_view(),
         name='catalog_item_modal_update'),
    path('catalogs/<int:catalog_id>/items/create/', views.CatalogItemCreateView.as_view(), name='catalog_item_create'),
    path('catalogs/items/update/<int:pk>/', views.CatalogItemUpdateView.as_view(), name='catalog_item_update'),
    path('catalogs/items/toggle/<int:pk>/', views.CatalogItemToggleStatusView.as_view(), name='catalog_item_toggle'),

    # 5. Ubicaciones Geográficas
    path('settings/locations/', views.LocationListView.as_view(), name='location_list'),
    path('settings/locations/create/', views.LocationCreateView.as_view(), name='location_create'),
    path('settings/locations/update/<int:pk>/', views.LocationUpdateView.as_view(), name='location_update'),
    path('settings/locations/toggle/<int:pk>/', views.location_toggle_status, name='location_toggle'),
    path('settings/locations/options/', views.LocationCascadeOptionsView.as_view(), name='location_list_json'),

    # 6. Configuración del Sistema y Hoja Membretada
    path('settings/letterhead/', views.SystemLetterheadView.as_view(), name='system_letterhead'),
    path('settings/letterhead/modal/', views.SystemConfigurationModalView.as_view(), name='system_configuration_modal'),
]
