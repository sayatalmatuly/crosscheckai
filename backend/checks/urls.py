from django.urls import path

from . import views

urlpatterns = [
    path("me", views.me),
    path("dashboard", views.dashboard),
    path("engineer", views.engineer),
    path("projects", views.projects),
    path("projects/<int:pk>", views.project_detail),
    path("projects/<int:pk>/upload", views.project_upload),
    path("drawings", views.drawings),
    path("drawings/<int:pk>", views.drawing_detail),
    path("search", views.search),
]
