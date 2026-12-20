plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.gpsmaps"
    compileSdk = 34

    defaultConfig {
        applicationId = "app.gpsmaps"
        minSdk = 26
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "0.1." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    // The web app (../../web) is bundled as-is into the APK assets and served to the
    // WebView from https://appassets.androidplatform.net/ by MainActivity.
    sourceSets["main"].assets.srcDirs("src/main/assets", "../../web")
}

// Intentionally NO dependencies: no Google Play Services, no AndroidX, no Firebase.
// Only the Android framework + Kotlin stdlib (added automatically by the Kotlin plugin).
