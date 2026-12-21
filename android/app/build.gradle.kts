plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "com.bingostudio.caller"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.bingostudio.caller"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // Registered Google Cast Custom Web Receiver App ID
        buildConfigField("String", "CAST_APP_ID", "\"1FFED2B5\"")
        buildConfigField("String", "CAST_NAMESPACE", "\"urn:x-cast:com.custombingo.game\"")
    }

    buildTypes {
        debug {
            // Hard-coded staging backend URL (no manual server URL field in app UI)
            buildConfigField("String", "API_BASE_URL", "\"https://dykata.com/bingo/api/v1\"")
            buildConfigField("String", "PLAY_BASE_URL", "\"https://dykata.com/bingo\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            // Uses debug keystore for local sideload testing until Play Store upload key in Milestone 6
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Flip these single constants when the dedicated production domain is registered
            buildConfigField("String", "API_BASE_URL", "\"https://dykata.com/bingo/api/v1\"")
            buildConfigField("String", "PLAY_BASE_URL", "\"https://dykata.com/bingo\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")

    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")

    // Networking & JSON
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Image loading (supports curated https:// & server assets with graceful fallback)
    implementation("io.coil-kt:coil-compose:2.7.0")

    // Google Cast SDK + MediaRouter for native MediaRouteButton
    implementation("com.google.android.gms:play-services-cast-framework:21.5.0")
    implementation("androidx.mediarouter:mediarouter:1.7.0")

    // Native offline QR bitmap generator for Join Code full-screen sheet
    implementation("com.google.zxing:core:3.5.3")

    testImplementation("junit:junit:4.13.2")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
