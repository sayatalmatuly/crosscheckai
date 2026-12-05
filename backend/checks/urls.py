from django.urls import path

from . import views

urlpatterns = [
    path("health", views.health),
    path("me", views.me),
    path("dashboard", views.dashboard),
    path("engineer", views.engineer),
    path("projects", views.projects),
    path("projects/<int:pk>", views.project_detail),
    path("projects/<int:pk>/upload", views.project_upload),
    path("uploads/sign", views.upload_sign),
    path("uploads/complete", views.upload_complete),
    path("drawings", views.drawings),
    path("drawings/<int:pk>", views.drawing_detail),
    path("drawings/<int:pk>/geometry", views.drawing_geometry),
    path("drawings/<int:pk>/file", views.drawing_file),
    path("search", views.search),
    path("organization", views.organization),
    path("map", views.site_map),
    path("projects/<int:pk>/site", views.project_site),
    path("osm/buildings", views.osm_buildings),
    path("issues/<int:pk>", views.issue_detail),
    path("team", views.team),
    path("team/invite", views.team_invite),
    path("team/<int:pk>", views.team_member),
    path("calcs", views.calcs),
    path("calcs/<int:pk>", views.calc_detail),
    path("reports", views.reports_list),
    path("reports/preview", views.report_preview),
    path("reports/<int:pk>/file", views.report_file),
]
