import groovy.json.JsonSlurper
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import javax.imageio.ImageIO
import javax.inject.Inject
import org.gradle.process.ExecOperations
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

val repo: Directory = rootProject.layout.projectDirectory.dir("..")

// The Firebase project's settings for one app id, from google-services.json when it is there
// (the Firebase console gives it; it is not in the repository). Read here rather than by the
// google-services plugin, which would also bring analytics' settings: what the app needs
// goes into BuildConfig, and App.kt starts Firebase with it. Without the file all four are
// empty, and the app has no notifications.
// Read through providers, so that the configuration cache knows of the file.
val googleServices: String? =
    providers.fileContents(layout.projectDirectory.file("google-services.json")).asText.orNull

fun firebaseOf(appId: String): Map<String, String> {
    val none = mapOf("FCM_APP_ID" to "", "FCM_API_KEY" to "", "FCM_PROJECT_ID" to "", "FCM_SENDER_ID" to "")
    val text = googleServices ?: return none
    val json = JsonSlurper().parseText(text) as Map<*, *>
    val project = json["project_info"] as? Map<*, *> ?: return none
    val client = (json["client"] as? List<*>)?.filterIsInstance<Map<*, *>>()?.firstOrNull {
        val info = it["client_info"] as? Map<*, *>
        (info?.get("android_client_info") as? Map<*, *>)?.get("package_name") == appId
    } ?: return none.also { logger.warn("google-services.json has no app $appId: no notifications") }
    val info = client["client_info"] as Map<*, *>
    val key = (client["api_key"] as? List<*>)?.firstOrNull() as? Map<*, *>
    val found = mapOf(
        "FCM_APP_ID" to info["mobilesdk_app_id"],
        "FCM_API_KEY" to key?.get("current_key"),
        "FCM_PROJECT_ID" to project["project_id"],
        "FCM_SENDER_ID" to project["project_number"],
    ).mapValues { (_, v) -> v?.toString().orEmpty() }
    found.forEach { (k, v) -> require(Regex("[A-Za-z0-9:._-]*").matches(v)) { "google-services.json: $k" } }
    return found
}

android {
    namespace = "dev.shinochan.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.shinochan.app"
        minSdk = 29
        targetSdk = 35
        versionCode = 11
        versionName = "0.10.0"
        // The device check of the mini-apps (src/androidTest), debug builds only.
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // Phones. Lynx's svg and markdown renderers have no x86_64 build, so the emulator
        // takes this one too (its images from Android 11 on translate arm64).
        ndk { abiFilters += "arm64-v8a" }
    }

    buildFeatures { buildConfig = true }

    buildTypes {
        debug {
            // An app of its own beside the release: it can be pointed at any page, so it must
            // not have the release's kept link, or the key to it.
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
            // Where a debug build loads the page from when the intent does not say: empty
            // is the packed bundle. -Pshinochan.devUrl=http://...:3100/main.lynx.bundle
            val devUrl = providers.gradleProperty("shinochan.devUrl").getOrElse("")
            require(Regex("""(https?://[^\s"\\$]+)?""").matches(devUrl)) { "shinochan.devUrl: $devUrl" }
            buildConfigField("String", "DEV_URL", "\"$devUrl\"")
            for ((name, value) in firebaseOf("dev.shinochan.app.debug")) {
                buildConfigField("String", name, "\"$value\"")
            }
        }
        release {
            for ((name, value) in firebaseOf("dev.shinochan.app")) {
                buildConfigField("String", name, "\"$value\"")
            }
            // For installing by hand, not for a store: signed with this PC's debug key.
            signingConfig = signingConfigs.getByName("debug")
            isMinifyEnabled = false
        }
    }

    packaging {
        // Lynx's parts each bring the C++ runtime.
        jniLibs.pickFirsts += "**/libc++_shared.so"
        // Unpacked at install: Fresco's old loader would copy all of them again at the first
        // start otherwise.
        jniLibs.useLegacyPackaging = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_17 } }

dependencies {
    implementation(libs.lynx)
    implementation(libs.lynx.jssdk)
    implementation(libs.lynx.trace)
    implementation(libs.lynx.primjs)
    implementation(libs.lynx.service.image)
    implementation(libs.fresco)
    implementation(libs.fresco.animated.base)
    // Elements outside the engine: <input>, <textarea>, <svg>, <overlay> (lynx-ui's sheets),
    // and <markdown>, chosen for her longer replies. The parts of the bundle that nothing here
    // uses bring players and browsers along: left out, their elements do not exist.
    implementation(libs.lynx.xelement) {
        for (part in listOf("animax", "video", "webview", "viewpager", "scroll-coordinator", "refresh")) {
            exclude(group = "org.lynxsdk.lynx", module = "xelement-$part")
        }
        exclude(group = "io.github.scwang90")
    }
    implementation(libs.lynx.xelement.input)
    implementation(libs.lynx.servalsvg)
    implementation(libs.lynx.serval.markdown)
    implementation(libs.lynx.textra)
    implementation(libs.okhttp)
    implementation(libs.androidx.activity)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.core)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)

    debugImplementation(libs.lynx.devtool)
    debugImplementation(libs.lynx.service.devtool)
    debugImplementation(libs.lynx.service.log)

    testImplementation(libs.junit)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.org.json)
    androidTestImplementation(libs.androidx.test.runner)
}

// Builds the page (`rsbuild build`) into the APK's assets: lynx/main.lynx.bundle, and its
// fonts under lynx/static/font.
abstract class PackPage @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val sources: ConfigurableFileCollection

    @get:Internal
    abstract val repo: DirectoryProperty

    @get:OutputDirectory
    abstract val assets: DirectoryProperty

    @TaskAction
    fun pack() {
        val out = assets.get().asFile
        out.deleteRecursively()
        exec.exec {
            workingDir = repo.get().asFile
            commandLine(
                "node", "node_modules/@rsbuild/core/bin/rsbuild.js", "build",
                "--dist-path", out.resolve("lynx").absolutePath,
            )
        }
    }
}

// The launcher icon. Her picture is not in the repository (src/assets/art/ is ignored):
// without it the icon is a plain placeholder.
abstract class MakeIcon : DefaultTask() {
    // A list, not a single file: it may be missing.
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val art: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val res: DirectoryProperty

    @TaskAction
    fun make() {
        val out = res.get().asFile
        out.deleteRecursively()
        val file = art.files.singleOrNull { it.exists() }
        if (file == null) {
            out.resolve("drawable").apply { mkdirs() }
                .resolve("ic_launcher_art.xml").writeText(PLACEHOLDER)
            return
        }
        val picture = ImageIO.read(file)
        for ((density, scale) in listOf("xhdpi" to 2, "xxhdpi" to 3, "xxxhdpi" to 4)) {
            val dir = out.resolve("drawable-$density").apply { mkdirs() }
            ImageIO.write(layer(picture, scale), "png", dir.resolve("ic_launcher_art.png"))
        }
    }

    // An adaptive icon's layer is 108dp, and the launcher's mask shows the middle 72dp:
    // the whole picture goes there. Around it, only seen while the launcher moves the
    // layer, its edge pixels go on.
    private fun layer(picture: BufferedImage, scale: Int): BufferedImage {
        val seen = 72 * scale
        val bleed = 18 * scale
        var small = picture
        // Halved step by step: one big step would skip pixels.
        while (small.width / 2 >= seen) small = resize(small, small.width / 2)
        small = resize(small, seen)
        val full = BufferedImage(108 * scale, 108 * scale, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until full.height) for (x in 0 until full.width) {
            full.setRGB(
                x, y,
                small.getRGB((x - bleed).coerceIn(0, seen - 1), (y - bleed).coerceIn(0, seen - 1)),
            )
        }
        return full
    }

    private fun resize(from: BufferedImage, size: Int): BufferedImage {
        val to = BufferedImage(size, size, BufferedImage.TYPE_INT_RGB)
        val g = to.createGraphics()
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC)
        g.drawImage(from, 0, 0, size, size, null)
        g.dispose()
        return to
    }

    private companion object {
        // A pair of round glasses.
        val PLACEHOLDER = """
            <vector xmlns:android="http://schemas.android.com/apk/res/android"
                android:width="108dp" android:height="108dp"
                android:viewportWidth="108" android:viewportHeight="108">
                <path android:fillColor="#F7F6F4" android:pathData="M0,0h108v108h-108z" />
                <path android:strokeColor="#262329" android:strokeWidth="3"
                    android:pathData="M29,54a10,10 0 1,0 20,0a10,10 0 1,0 -20,0M59,54a10,10 0 1,0 20,0a10,10 0 1,0 -20,0M49,52q5,-4 10,0" />
            </vector>
        """.trimIndent()
    }
}

val packPage = tasks.register<PackPage>("packPage") {
    group = "build"
    description = "Builds the page into the APK's assets."
    this.repo = layout.dir(provider { rootProject.projectDir.parentFile })
    sources.from(
        fileTree(rootProject.projectDir.parentFile) {
            include("src/**", "scripts/art.mjs", "scripts/dev-host.mjs")
            include("rsbuild.config.ts", "tsconfig*.json", "package.json", "package-lock.json")
            exclude("src/__tests__/**", "src/assets/art/shino-icon-full.jpg")
        },
    )
}

val makeIcon = tasks.register<MakeIcon>("makeIcon") {
    group = "build"
    description = "Makes the launcher icon from her picture, when it is there."
    art.from(repo.file("src/assets/art/shino-icon-full.jpg"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(packPage, PackPage::assets)
        variant.sources.res?.addGeneratedSourceDirectory(makeIcon, MakeIcon::res)
    }
}
