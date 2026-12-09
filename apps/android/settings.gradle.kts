pluginManagement {
    val mirror = providers.gradleProperty("shelvr.mavenMirror").orNull
    repositories {
        if (mirror != null) maven(mirror)
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    val mirror = providers.gradleProperty("shelvr.mavenMirror").orNull
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        if (mirror != null) maven(mirror)
        mavenCentral()
    }
}

rootProject.name = "shelvr-android"
include(":kit", ":app", ":benchmark")
