import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

fun setting(name: String): String =
    providers.gradleProperty(name).orElse(providers.environmentVariable(name)).getOrElse("")

val debugKeystore: File? =
    setting("SHELVR_DEBUG_KEYSTORE").ifEmpty { null }?.let(::file)
        ?: File(System.getProperty("user.home"), ".config/shelvr/android-debug.keystore").takeIf { it.isFile }

val revenueCatKeys = Properties().apply {
    rootProject.file("revenuecat.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}

fun revenueCatKey(name: String): String = setting(name).ifEmpty { revenueCatKeys.getProperty(name, "") }

android {
    namespace = "app.shelvr.save"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "app.shelvr.save"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        getByName("debug") {
            if (debugKeystore != null) {
                storeFile = debugKeystore
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".preview"
            signingConfig = signingConfigs.getByName("debug")
            manifestPlaceholders["mapsApiKey"] = setting("GOOGLE_MAPS_API_KEY_DEBUG")
            buildConfigField("String", "SHELVR_VARIANT", "\"development\"")
            buildConfigField("String", "CONVEX_URL", "\"https://amicable-antelope-639.convex.cloud\"")
            manifestPlaceholders["oauthScheme"] = "shelvr-preview"
            resValue("string", "app_name", "Shelvr Preview")
            buildConfigField("String", "REVENUECAT_KEY", "\"${revenueCatKey("REVENUECAT_TEST_KEY")}\"")
        }
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("String", "SHELVR_VARIANT", "\"production\"")
            buildConfigField("String", "CONVEX_URL", "\"https://amiable-setter-120.convex.cloud\"")
            manifestPlaceholders["oauthScheme"] = "shelvr"
            manifestPlaceholders["mapsApiKey"] = setting("GOOGLE_MAPS_API_KEY")
            resValue("string", "app_name", "Shelvr")
            buildConfigField("String", "REVENUECAT_KEY", "\"${revenueCatKey("REVENUECAT_ANDROID_KEY")}\"")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(project(":kit"))
    implementation(libs.convex.android)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.core.ktx)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.process)
    implementation(libs.browser)
    implementation(libs.revenuecat)
    implementation(libs.revenuecat.ui)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.uiautomator)
}
