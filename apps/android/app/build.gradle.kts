plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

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
        manifestPlaceholders["googleMapsApiKey"] = providers.gradleProperty("GOOGLE_MAPS_API_KEY")
            .orElse(providers.environmentVariable("GOOGLE_MAPS_API_KEY")).getOrElse("")
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".preview"
            buildConfigField("String", "SHELVR_VARIANT", "\"development\"")
            buildConfigField("String", "CONVEX_URL", "\"https://amicable-antelope-639.convex.cloud\"")
            val webUrl = providers.gradleProperty("SHELVR_WEB_URL").orElse(providers.environmentVariable("SHELVR_WEB_URL")).getOrElse("")
            buildConfigField("String", "SHELVR_WEB_URL", "\"${webUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
            manifestPlaceholders["oauthScheme"] = "shelvr-preview"
            resValue("string", "app_name", "Shelvr Preview")
        }
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("String", "SHELVR_VARIANT", "\"production\"")
            buildConfigField("String", "CONVEX_URL", "\"https://amiable-setter-120.convex.cloud\"")
            buildConfigField("String", "SHELVR_WEB_URL", "\"\"")
            manifestPlaceholders["oauthScheme"] = "shelvr"
            resValue("string", "app_name", "Shelvr")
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
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material.icons.core)
    implementation(libs.maps.compose)
    debugImplementation(libs.compose.ui.tooling)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.uiautomator)
}
