from django.core.paginator import Paginator


def paginate_queryset(request, queryset, per_page=10):
    """
    Pagina el queryset normalmente. Si la petición incluye ?export=true,
    devuelve todos los registros en una sola página para que los templates
    y vistas sigan usando page_obj.object_list y page_obj.paginator sin cambios.
    """
    if request.GET.get('export') == 'true':
        total = queryset.count()
        paginator = Paginator(queryset, max(total, 1))
        return paginator.get_page(1)

    paginator = Paginator(queryset, per_page)
    page_number = request.GET.get('page') or 1
    return paginator.get_page(page_number)