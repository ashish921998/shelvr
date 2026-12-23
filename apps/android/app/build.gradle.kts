import java.util.Properties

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

val revenueCatKeys = Properties().apply {
    rootProject.file("revenuecat.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}

fun revenueCatKey(name: String): String = setting(name).ifEmpty { revenueCatKeys.getProperty(name, "") }

val googleServices: String? = setting("GOOGLE_SERVICES_JSON").ifEmpty { null }?.let { path ->
    file(path).takeIf { it.isFile }?.readText() ?: error("GOOGLE_SERVICES_JSON is not a file: $path")
} ?: file("google-services.json").takeIf { it.isFile }?.readText()

fun firebaseFields(packageName: String): Map<String, String> {
    val root = googleServices?.let { groovy.json.JsonSlurper().parseText(it) as Map<*, *> } ?: return emptyMap()
    val project = root["project_info"] as Map<*, *>
    val client = (root["client"] as List<*>).map { it as Map<*, *> }.firstOrNull {
        ((it["client_info"] as? Map<*, *>)?.get("android_client_info") as? Map<*, *>)?.get("package_name") == packageName
    } ?: return emptyMap()
    return mapOf(
        "FIREBASE_APP_ID" to (client["client_info"] as Map<*, *>)["mobilesdk_app_id"].toString(),
        "FIREBASE_API_KEY" to ((client["api_key"] as List<*>).first() as Map<*, *>)["current_key"].toString(),
        "FIREBASE_PROJECT_ID" to project["project_id"].toString(),
        "FIREBASE_SENDER_ID" to project["project_number"].toString(),
    )
}

fun com.android.build.api.dsl.ApplicationBuildType.firebase(packageName: String) {
    val fields = firebaseFields(packageName)
    for (name in listOf("FIREBASE_APP_ID", "FIREBASE_API_KEY", "FIREBASE_PROJECT_ID", "FIREBASE_SENDER_ID")) {
        buildConfigField("String", name, "\"${fields[name].orEmpty()}\"")
    }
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
        val posthog = { name: String -> providers.environmentVariable(name).orElse("").get() }
        buildConfigField("String", "POSTHOG_PROJECT_TOKEN", "\"${posthog("POSTHOG_PROJECT_TOKEN")}\"")
        buildConfigField("String", "POSTHOG_HOST", "\"${posthog("POSTHOG_HOST")}\"")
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
            val webUrl = providers.gradleProperty("SHELVR_WEB_URL").orElse(providers.environmentVariable("SHELVR_WEB_URL")).getOrElse("")
            buildConfigField("String", "SHELVR_WEB_URL", "\"${webUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
            manifestPlaceholders["oauthScheme"] = "shelvr-preview"
            resValue("string", "app_name", "Shelvr Preview")
            firebase("app.shelvr.save.preview")
            buildConfigField("String", "REVENUECAT_KEY", "\"${revenueCatKey("REVENUECAT_TEST_KEY")}\"")
        }
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("String", "SHELVR_VARIANT", "\"production\"")
            buildConfigField("String", "CONVEX_URL", "\"https://amiable-setter-120.convex.cloud\"")
            buildConfigField("String", "SHELVR_WEB_URL", "\"\"")
            manifestPlaceholders["oauthScheme"] = "shelvr"
            manifestPlaceholders["mapsApiKey"] = setting("GOOGLE_MAPS_API_KEY")
            resValue("string", "app_name", "Shelvr")
            firebase("app.shelvr.save")
            buildConfigField("String", "REVENUECAT_KEY", "\"${revenueCatKey("REVENUECAT_ANDROID_KEY")}\"")
        }
        create("benchmark") {
            initWith(getByName("release"))
            applicationIdSuffix = ".preview"
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
            isProfileable = true
            manifestPlaceholders["mapsApiKey"] = setting("GOOGLE_MAPS_API_KEY_DEBUG")
            manifestPlaceholders["oauthScheme"] = "shelvr-preview"
            buildConfigField("String", "SHELVR_VARIANT", "\"development\"")
            buildConfigField("String", "CONVEX_URL", "\"https://amicable-antelope-639.convex.cloud\"")
            resValue("string", "app_name", "Shelvr Preview")
            firebase("app.shelvr.save.preview")
            buildConfigField("String", "REVENUECAT_KEY", "\"${revenueCatKey("REVENUECAT_TEST_KEY")}\"")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }

    androidResources {
        generateLocaleConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets["main"].assets.srcDir("../../ios/Shelvr/CityPictures")
    sourceSets["main"].assets.srcDir("../../ios/Shelvr/LaunchPictures")
    sourceSets["main"].assets.srcDir("../../ios/Shelvr/Fonts")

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
    register("benchmark") { enabled.set(false) }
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
    implementation(libs.exifinterface)
    implementation(libs.browser)
    implementation(libs.revenuecat)
    implementation(libs.revenuecat.ui)
    implementation(libs.play.review)
    implementation(libs.posthog.android)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    implementation(libs.fragment)
    implementation(libs.work.runtime)
    implementation(libs.navigation3.ui)
    implementation(libs.lifecycle.viewmodel.navigation3)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material.icons.core)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.maps.compose)
    implementation(libs.maps.compose.utils)
    debugImplementation(libs.compose.ui.tooling)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.uiautomator)
}
