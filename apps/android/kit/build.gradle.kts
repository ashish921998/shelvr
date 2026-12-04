plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
}

sourceSets {
    test {
        resources.srcDir(rootProject.file("../ios/TestData"))
    }
}

val locales = rootProject.file("../native/src/locales")
val appResources = rootProject.file("app/src/main/res")

tasks.register<JavaExec>("generateStringResources") {
    group = "build"
    description = "Writes the app's string resources from apps/native/src/locales."
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("app.shelvr.kit.platform.copy.StringResources")
    args(locales.path, appResources.path)
}

tasks.test {
    systemProperty("shelvr.locales", locales.path)
    systemProperty("shelvr.appResources", appResources.path)
    systemProperty("shelvr.analytics", rootProject.file("../native/src/lib/analytics.ts").path)
    inputs.dir(locales).withPropertyName("locales").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(appResources).withPropertyName("appResources").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file(rootProject.file("../native/src/lib/analytics.ts")).withPropertyName("analytics").withPathSensitivity(PathSensitivity.RELATIVE)
}
