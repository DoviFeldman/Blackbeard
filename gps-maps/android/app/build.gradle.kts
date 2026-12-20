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
        versionName = "0.2." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
    }

    // One fixed signing key, so every APK from CI installs as an update over the previous one.
    // ci/gps-maps-ci.keystore is a PUBLIC key committed on purpose (like Android's debug key):
    // it only keeps updates working. To sign with a private key instead, set the environment
    // variables below (the workflow takes them from repository secrets when they exist);
    // phones with the old signature then need one uninstall.
    signingConfigs {
        create("ci") {
            storeFile = file(System.getenv("GPSMAPS_KEYSTORE") ?: rootProject.file("ci/gps-maps-ci.keystore").path)
            storePassword = System.getenv("GPSMAPS_KEYSTORE_PASSWORD") ?: "gps-maps-public"
            keyAlias = System.getenv("GPSMAPS_KEY_ALIAS") ?: "gpsmaps"
            keyPassword = System.getenv("GPSMAPS_KEY_PASSWORD") ?: "gps-maps-public"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("ci")
        }
        debug {
            signingConfig = signingConfigs.getByName("ci")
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
