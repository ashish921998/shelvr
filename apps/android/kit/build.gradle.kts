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
