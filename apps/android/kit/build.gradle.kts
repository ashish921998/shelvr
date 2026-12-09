plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.animalsniffer)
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
    signature(libs.gummy.bears.api26) { artifact { type = "signature" } }
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
}

sourceSets {
    test {
        resources.srcDir(rootProject.file("../ios/TestData"))
        resources.srcDir(rootProject.file("../ios/ShelvrKit/Tests/ShelvrKitTests/Fixtures"))
    }
}

animalsniffer {
    sourceSets = listOf(project.sourceSets.main.get())
}

val locales = rootProject.file("../native/src/locales")
val appResources = rootProject.file("app/src/main/res")
val analyticsEvents = rootProject.file("../native/src/lib/analytics.ts")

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
    systemProperty("shelvr.analytics", analyticsEvents.path)
    inputs.dir(locales).withPropertyName("locales").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(appResources).withPropertyName("appResources").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file(analyticsEvents).withPropertyName("analytics").withPathSensitivity(PathSensitivity.RELATIVE)
}
