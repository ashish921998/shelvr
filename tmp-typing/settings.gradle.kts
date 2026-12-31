val mirror = providers.gradleProperty("mirror").orNull
pluginManagement {
    val mirror = providers.gradleProperty("mirror").orNull
    repositories { if (mirror != null) maven(mirror); google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement { repositories { google(); if (mirror != null) maven(mirror); mavenCentral() } }
rootProject.name = "typing"
include(":app")
