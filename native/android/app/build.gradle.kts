plugins {
    id("com.android.application")
}

android {
    namespace = "__PACKAGE_NAME__"
    compileSdk = 35

    defaultConfig {
        applicationId = "__PACKAGE_NAME__"
        minSdk = 24
        targetSdk = 35
        versionCode = __VERSION_CODE__
        versionName = "__VERSION_NAME__"
    }

    val signingStore = System.getenv("GANDI_STORE_FILE")
    if (!signingStore.isNullOrBlank()) {
        signingConfigs {
            create("release") {
                storeFile = file(signingStore)
                storePassword = System.getenv("GANDI_STORE_PASSWORD")
                keyAlias = System.getenv("GANDI_KEY_ALIAS")
                keyPassword = System.getenv("GANDI_KEY_PASSWORD")
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        getByName("release") {
            if (!signingStore.isNullOrBlank()) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            isShrinkResources = false
        }
    }
}

dependencies {
    implementation("androidx.core:core:1.15.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
