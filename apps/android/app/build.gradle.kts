plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.play.publisher)
}

fun setting(name: String): String =
    providers.gradleProperty(name).orElse(providers.environmentVariable(name)).getOrElse("")

val debugKeystore: File? =
    setting("SHELVR_DEBUG_KEYSTORE").ifEmpty { null }?.let(::file)
        ?: File(System.getProperty("user.home"), ".config/shelvr/android-debug.keystore").takeIf { it.isFile }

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
        }
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("String", "SHELVR_VARIANT", "\"production\"")
            buildConfigField("String", "CONVEX_URL", "\"https://amiable-setter-120.convex.cloud\"")
            manifestPlaceholders["oauthScheme"] = "shelvr"
            manifestPlaceholders["mapsApiKey"] = setting("GOOGLE_MAPS_API_KEY")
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

fun releaseSetting(name: String): String? = providers.environmentVariable(name).orNull?.takeIf { it.isNotBlank() }

val uploadKeystore = releaseSetting("SHELVR_UPLOAD_KEYSTORE")?.let(::file)
val playCredentials = releaseSetting("SHELVR_PLAY_CREDENTIALS")?.let(::file)

releaseSetting("SHELVR_VERSION_NAME")?.let { android.defaultConfig.versionName = it }
releaseSetting("SHELVR_VERSION_CODE_FLOOR")?.let {
    android.defaultConfig.versionCode =
        it.toIntOrNull()?.takeIf { code -> code > 1 } ?: error("SHELVR_VERSION_CODE_FLOOR must be a whole number above 1")
}

if (uploadKeystore != null) {
    val upload = android.signingConfigs.create("upload") {
        storeFile = uploadKeystore
        storePassword = releaseSetting("SHELVR_UPLOAD_STORE_PASSWORD") ?: error("SHELVR_UPLOAD_STORE_PASSWORD is not set")
        keyAlias = releaseSetting("SHELVR_UPLOAD_KEY_ALIAS") ?: error("SHELVR_UPLOAD_KEY_ALIAS is not set")
        keyPassword = releaseSetting("SHELVR_UPLOAD_KEY_PASSWORD") ?: error("SHELVR_UPLOAD_KEY_PASSWORD is not set")
    }
    android.buildTypes.getByName("release").signingConfig = upload
}

play {
    enabled.set(playCredentials != null)
    playCredentials?.let { serviceAccountCredentials.set(it) }
    track.set("alpha")
    defaultToAppBundles.set(true)
    resolutionStrategy.set(com.github.triplet.gradle.androidpublisher.ResolutionStrategy.AUTO)
    releaseStatus.set(
        when (releaseSetting("SHELVR_PLAY_RELEASE_STATUS") ?: "draft") {
            "draft" -> com.github.triplet.gradle.androidpublisher.ReleaseStatus.DRAFT
            "completed" -> com.github.triplet.gradle.androidpublisher.ReleaseStatus.COMPLETED
            else -> error("SHELVR_PLAY_RELEASE_STATUS must be draft or completed")
        },
    )
}

android.playConfigs {
    register("debug") { enabled.set(false) }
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
    debugImplementation(libs.compose.ui.tooling)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.uiautomator)
}
