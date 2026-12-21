package com.bingostudio.caller

import android.os.Bundle
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.bingostudio.caller.ui.AppScreen
import com.bingostudio.caller.ui.CallerViewModel
import com.bingostudio.caller.ui.screens.AuthScreen
import com.bingostudio.caller.ui.screens.LibraryPickerScreen
import com.bingostudio.caller.ui.screens.LiveCallerScreen
import com.bingostudio.caller.ui.theme.BingoColors
import com.bingostudio.caller.ui.theme.BingoStudioTheme

class MainActivity : AppCompatActivity() {

    private val vm: CallerViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContent {
            BingoStudioTheme {
                val ui by vm.ui.collectAsState()
                val cast by vm.castState.collectAsState()
                val ctx = LocalContext.current

                // Keep screen awake automatically while on the Live Caller screen
                DisposableEffect(ui.screen) {
                    if (ui.screen == AppScreen.CALLER) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                    onDispose {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }

                LaunchedEffect(ui.statusToast) {
                    ui.statusToast?.let { msg ->
                        Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()
                        vm.clearToast()
                    }
                }

                when (ui.screen) {
                    AppScreen.SPLASH -> Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(BingoColors.Bg),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator()
                    }

                    AppScreen.AUTH -> AuthScreen(
                        busy = ui.busy,
                        errorMessage = ui.errorMessage,
                        onSignIn = vm::signIn,
                        onRegister = vm::register
                    )

                    AppScreen.LIBRARIES -> LibraryPickerScreen(
                        ui = ui,
                        cast = cast,
                        onRefresh = vm::refreshLibrariesAndSessions,
                        onOpenLibrary = { vm.openLibrary(it) },
                        onResumeSession = vm::resumeSessionFromBanner,
                        onEndSession = vm::endSession,
                        onOpenCatalog = vm::openCatalogSheet,
                        onCloseCatalog = vm::closeCatalogSheet,
                        onImportPack = vm::importCatalogPack,
                        onSignOut = vm::signOut
                    )

                    AppScreen.CALLER -> LiveCallerScreen(
                        ui = ui,
                        cast = cast,
                        resolveAssetUrl = vm.api::resolveAssetUrl,
                        buildJoinUrl = vm::buildJoinUrl,
                        onBack = vm::backToLibraries,
                        onDrawNext = vm::drawNext,
                        onUndo = vm::undoDraw,
                        onReset = vm::resetGame,
                        onVerify = vm::verifyCard,
                        onDismissVerify = vm::dismissVerification,
                        onToggleFlashboard = vm::toggleFlashboard,
                        onToggleHistory = vm::toggleHistory,
                        onPublishCode = vm::publishGameCode,
                        onEndCode = vm::endSession,
                        onShowQr = vm::setQrSheetVisible,
                        onShowCastSettings = vm::setCastSettingsSheetVisible,
                        onUpdateDisplaySettings = vm::updateDisplaySettings
                    )
                }
            }
        }
    }
}
