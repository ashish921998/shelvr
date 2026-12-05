plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

fun setting(name: String): String =
    providers.gradleProperty(name).orElse(providers.environmentVariable(name)).getOrElse("")

val googleServices: Map<*, *>? = setting("GOOGLE_SERVICES_JSON").ifEmpty { null }?.let { path ->
    runCatching { groovy.json.JsonSlurper().parse(file(path)) as Map<*, *> }
        .getOrElse { throw GradleException("GOOGLE_SERVICES_JSON must be a readable Firebase JSON file.") }
}

fun firebaseValues(packageName: String): Map<String, String> {
    val json = googleServices ?: return emptyMap()
    val client = (json["client"] as? List<*>).orEmpty().filterIsInstance<Map<*, *>>().firstOrNull {
        ((it["client_info"] as? Map<*, *>)?.get("android_client_info") as? Map<*, *>)?.get("package_name") == packageName
    } ?: throw GradleException("GOOGLE_SERVICES_JSON requires a Firebase client for $packageName.")
    val project = json["project_info"] as? Map<*, *>
    val values = mapOf(
        "google_app_id" to (client["client_info"] as? Map<*, *>)?.get("mobilesdk_app_id"),
        "google_api_key" to (client["api_key"] as? List<*>)?.filterIsInstance<Map<*, *>>()?.firstOrNull()?.get("current_key"),
        "gcm_defaultSenderId" to project?.get("project_number"),
        "project_id" to project?.get("project_id"),
    ).mapValues { it.value?.toString().orEmpty() }
    values.filterValues { it.isEmpty() }.keys.firstOrNull()?.let {
        throw GradleException("GOOGLE_SERVICES_JSON has no $it for $packageName.")
    }
    return values
}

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
            firebaseValues("app.shelvr.save.preview").forEach { (name, value) -> resValue("string", name, value) }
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
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.uiautomator)
}
