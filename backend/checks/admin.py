from django.contrib import admin

from .models import Activity, Check, Drawing, Issue, Organization, Profile, Project

for m in (Organization, Profile, Project, Drawing, Check, Issue, Activity):
    admin.site.register(m)
