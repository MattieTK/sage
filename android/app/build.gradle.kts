plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The homepage's painting isn't part of the public source (src/home/Valley.tsx). With it, the first screen shows it.
// Without it, the app draws the same built-in valley the website falls back to.
abstract class CopyArtwork : DefaultTask() {
    /** empty when the painting isn't there */
    @get:InputFiles abstract val painting: ConfigurableFileCollection
    @get:OutputDirectory abstract val into: DirectoryProperty

    @TaskAction fun copy() {
        val images = into.dir("drawable-nodpi").get().asFile.apply { deleteRecursively(); mkdirs() }
        painting.filter { it.exists() }.forEach { it.copyTo(File(images, it.name)) }
    }
}
val artwork = tasks.register<CopyArtwork>("copyArtwork") { painting.from(rootProject.file("../src/home/valley.webp")) }
androidComponents.onVariants { it.sources.res?.addGeneratedSourceDirectory(artwork, CopyArtwork::into) }

android {
    namespace = "gg.tk.sage"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = "gg.tk.sage"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }

    // A release is signed with a key kept outside the repository. Without one, `assembleRelease` makes an unsigned APK.
    val keystore = System.getenv("SAGE_ANDROID_KEYSTORE")
    if (keystore != null) signingConfigs.create("release") {
        storeFile = file(keystore)
        storePassword = System.getenv("SAGE_ANDROID_KEYSTORE_PASSWORD")
        keyAlias = System.getenv("SAGE_ANDROID_KEY_ALIAS") ?: "sage"
        keyPassword = System.getenv("SAGE_ANDROID_KEY_PASSWORD") ?: System.getenv("SAGE_ANDROID_KEYSTORE_PASSWORD")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.browser:browser:1.10.0")
    implementation("androidx.core:core-splashscreen:1.2.0")
    implementation("androidx.webkit:webkit:1.18.0")
    testImplementation("junit:junit:4.13.2")
}
