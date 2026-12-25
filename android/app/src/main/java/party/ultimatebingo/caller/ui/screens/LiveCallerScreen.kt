package party.ultimatebingo.caller.ui.screens

import android.content.Context
import android.view.inputmethod.InputMethodManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.zIndex
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import party.ultimatebingo.caller.cast.CastUiState
import party.ultimatebingo.caller.core.BingoPrng
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.QrBitmapGenerator
import party.ultimatebingo.caller.ui.CallerUiState
import party.ultimatebingo.caller.ui.theme.BingoColors
import party.ultimatebingo.caller.ui.theme.contrastTextFor
import party.ultimatebingo.caller.ui.theme.parseHexColor
import java.util.Locale
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun LiveCallerScreen(
    ui: CallerUiState,
    cast: CastUiState,
    resolveAssetUrl: (String) -> String,
    buildJoinUrl: (String) -> String,
    onBack: () -> Unit,
    onDrawNext: () -> Boolean,
    onUndo: () -> Unit,
    onReset: () -> Unit,
    onVerify: (String) -> Unit,
    onDismissVerify: () -> Unit,
    onToggleFlashboard: () -> Unit,
    onToggleHistory: () -> Unit,
    onTogglePaperVerifier: () -> Unit,
    onPublishCode: (Boolean) -> Unit,
    onEndCode: (String) -> Unit,
    onShowQr: (Boolean) -> Unit,
    onShowCastSettings: (Boolean) -> Unit,
    onUpdateDisplaySettings: ((DisplaySettings) -> DisplaySettings) -> Unit,
    onUpdateGamePricing: (Int, Int) -> Unit,
    onSetPlayAlongEnabled: (Boolean) -> Unit,
    onSetTimedDrawsEnabled: (Boolean) -> Unit,
    onSetHostPlayerName: (String) -> Unit,
    onSetAutoDrawSeconds: (Int) -> Unit,
    onSetShowQrLobby: (Boolean) -> Unit,
    onToggleAutoDrawPlayPause: () -> Unit,
    onToggleHostPause: () -> Unit,
    onDismissPauseOverlay: () -> Unit,
    onExitPlayAlongSeat: () -> Unit,
    onToggleHostCardDaub: (Long, String) -> Unit,
    onSubmitHostBingo: () -> Unit,
    onKeepPlayingAfterBingo: () -> Unit,
    onEndRoundWithTrophy: () -> Unit,
    onStartNewRound: () -> Unit,
    onSwitchLibrary: () -> Unit,
    onDismissCastDisconnect: () -> Unit,
    onDisconnectAndEndPlayAlong: () -> Unit,
    onExitPlayAlongToPanel: () -> Unit
) {
    val lib = ui.selectedLibrary ?: return
    val haptic = LocalHapticFeedback.current
    val localView = LocalView.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val dismissKeyboard = {
        focusManager.clearFocus(force = true)
        keyboardController?.hide()
        val imm = localView.context.getSystemService(Context.INPUT_METHOD_SERVICE)
            as? InputMethodManager
        imm?.hideSoftInputFromWindow(localView.windowToken, 0)
        imm?.hideSoftInputFromWindow(localView.rootView.windowToken, 0)
        localView.clearFocus()
    }
    val part = remember(lib.items) { BingoPrng.partitionLibraryIntoColumns(lib.items) }
    val byKey = remember(lib.items) { lib.items.associateBy { BingoPrng.getItemKey(it) } }
    val colShort = remember(lib.columns) { BingoPrng.resolveColumnShortCodes(lib.columns.labels) }
    val colFull = remember(lib.columns) { BingoPrng.resolveColumnFullNames(lib.columns.fullNames) }
    val colColors = remember(lib.columns) { BingoPrng.resolveColumnColors(lib.columns.colors).map { parseHexColor(it) } }

    val drawnItems = remember(ui.drawnKeys, byKey) { ui.drawnKeys.mapNotNull { byKey[it] } }
    val currentItem = drawnItems.lastOrNull()
    val currentKey = currentItem?.let { BingoPrng.getItemKey(it) }
    val calledSet = remember(ui.drawnKeys) { ui.drawnKeys.toSet() }
    val remaining = (lib.items.size - drawnItems.size).coerceAtLeast(0)
    val minDrawsForBingo = if (lib.hasFreeSpace) 4 else 5

    if (ui.isPlayAlongPlaying) {
        PlayAlongPlayerView(
            ui = ui,
            cast = cast,
            libName = lib.name,
            libItems = lib.items,
            hasFreeSpace = lib.hasFreeSpace,
            colShort = colShort,
            colColors = colColors,
            drawnCount = drawnItems.size,
            minDrawsForBingo = minDrawsForBingo,
            onToggleHostCardDaub = onToggleHostCardDaub,
            onSubmitHostBingo = {
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                onSubmitHostBingo()
            },
            onKeepPlayingAfterBingo = onKeepPlayingAfterBingo,
            onEndRoundWithTrophy = onEndRoundWithTrophy,
            onToggleHostPause = onToggleHostPause,
            onDismissPauseOverlay = onDismissPauseOverlay,
            onExitPlayAlongSeat = onExitPlayAlongSeat,
            onDisconnectAndEndPlayAlong = onDisconnectAndEndPlayAlong,
            onExitPlayAlongToPanel = onExitPlayAlongToPanel
        )
        return
    }

    var seedInput by remember { mutableStateOf("") }
    var confirmReset by remember { mutableStateOf(false) }
    var confirmEndRoundPanel by remember { mutableStateOf(false) }
    var confirmNewCode by remember { mutableStateOf(false) }
    var confirmEndCode by remember { mutableStateOf(false) }
    var selectedHostCardIdx by remember(ui.hostSeeds) { mutableStateOf(0) }

    Scaffold(
        containerColor = BingoColors.Bg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = BingoColors.Card),
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = BingoColors.Text)
                    }
                },
                title = {
                    Column {
                        Text(
                            lib.name,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 16.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            if (cast.connected) "Casting: ${cast.deviceName}" else if (cast.connecting) "Connecting to TV…" else "Not Casting",
                            fontSize = 11.5.sp,
                            color = if (cast.connected) BingoColors.Success else BingoColors.Muted
                        )
                    }
                },
                actions = {
                    NativeCastButton()
                    IconButton(onClick = { onShowCastSettings(true) }) {
                        Icon(Icons.Default.Settings, contentDescription = "Game & TV Settings", tint = BingoColors.Text)
                    }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // ==================== CAST DISCONNECT GUARD BANNER ====================
            ui.castDisconnectBanner?.let { msg ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(BingoColors.Warn.copy(alpha = 0.16f))
                        .border(1.dp, BingoColors.Warn.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        msg,
                        color = Color(0xFFFDE68A),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = onDismissCastDisconnect) {
                        Text("OK", color = Color(0xFFFDE68A), fontWeight = FontWeight.Bold)
                    }
                }
            }

            // ==================== ACTIVE CLAIM VERIFICATION BANNER ====================
            ui.activeClaimBanner?.let { banner ->
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF1E3A8A).copy(alpha = 0.55f))
                        .border(1.5.dp, Color(0xFF60A5FA), RoundedCornerShape(12.dp))
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        banner,
                        color = Color(0xFFDBEAFE),
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Black,
                        textAlign = TextAlign.Center
                    )
                }
            }

            // ==================== POST-BINGO CONTROL BAR ====================
            ui.postBingoWinner?.let { win ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF064E3B)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.5.dp, BingoColors.Success, RoundedCornerShape(14.dp))
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            if (win.winningCards.size > 1) "🎉 BINGO! — ${win.playerName.uppercase()} (${win.winningCards.size} Cards)"
                            else "🎉 BINGO! — ${win.playerName.uppercase()}",
                            fontWeight = FontWeight.Black,
                            fontSize = 18.sp,
                            color = Color(0xFFD1FAE5)
                        )
                        if (win.linesText.isNotBlank()) {
                            Text(
                                "Winning line(s): ${win.linesText}",
                                fontSize = 13.sp,
                                color = Color(0xFFA7F3D0)
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = onKeepPlayingAfterBingo,
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB)),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("▶ Keep Playing", fontWeight = FontWeight.Bold)
                            }
                            Button(
                                onClick = onEndRoundWithTrophy,
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706)),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("🏆 End Round", fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }

            // ==================== POST-ROUND CHAMPION TROPHY CARD ====================
            if (ui.roundSummaryMode) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF1F2437)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.5.dp, Color(0xFFFBBF24), RoundedCornerShape(14.dp))
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Text(
                            "🏆 Round ${ui.roundNumber} Champions",
                            fontWeight = FontWeight.Black,
                            fontSize = 20.sp,
                            color = Color(0xFFFDE68A)
                        )
                        if (ui.roundWinners.isEmpty()) {
                            Text(
                                "No verified BINGO winners recorded this round.",
                                color = BingoColors.Muted,
                                fontSize = 13.sp
                            )
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                ui.roundWinners.forEachIndexed { idx, w ->
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(9.dp))
                                            .background(BingoColors.Bg)
                                            .padding(horizontal = 12.dp, vertical = 8.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            "${idx + 1}. ${w.displayName.uppercase()}",
                                            fontWeight = FontWeight.ExtraBold,
                                            fontSize = 14.5.sp,
                                            color = BingoColors.Text
                                        )
                                        if (w.linesText.isNotBlank()) {
                                            Text(
                                                w.linesText,
                                                fontSize = 12.sp,
                                                color = Color(0xFFFCD34D)
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        HorizontalDivider(color = BingoColors.Border)

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    "Show QR Code for New Players",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.5.sp
                                )
                                Text(
                                    "Displays join QR on the TV between rounds.",
                                    fontSize = 11.5.sp,
                                    color = BingoColors.Muted
                                )
                            }
                            Switch(
                                checked = ui.showQrLobby,
                                onCheckedChange = onSetShowQrLobby
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = onStartNewRound,
                                enabled = !ui.busy && ui.activeSession != null,
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(containerColor = BingoColors.Success, contentColor = Color(0xFF052E16)),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("🔄 Start New Round", fontWeight = FontWeight.Black, fontSize = 13.sp)
                            }
                            OutlinedButton(
                                onClick = onSwitchLibrary,
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("📚 Switch Library", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            }
                        }
                    }
                }
            }

            // ==================== 1. GAME CONTROLS ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            if (ui.activeSession != null) "Round ${ui.roundNumber} Controls" else "Game Controls",
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 16.sp
                        )
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(BingoColors.Elevated)
                                .padding(horizontal = 10.dp, vertical = 3.dp)
                        ) {
                            Text(
                                if (lib.hasFreeSpace) "FREE Space On" else "No FREE Space",
                                fontSize = 11.5.sp,
                                color = BingoColors.Muted,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    if (ui.timedDrawsEnabled || ui.playAlongEnabled) {
                        if (drawnItems.isEmpty()) {
                            Button(
                                onClick = {
                                    onToggleAutoDrawPlayPause()
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                },
                                enabled = remaining > 0,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(58.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = BingoColors.Success,
                                    contentColor = Color(0xFF052E16)
                                )
                            ) {
                                Text(
                                    "▶ Play",
                                    fontSize = 20.sp,
                                    fontWeight = FontWeight.Black
                                )
                            }
                        } else if (ui.playAlongEnabled) {
                            Button(
                                onClick = {
                                    onToggleAutoDrawPlayPause()
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                },
                                enabled = remaining > 0 || ui.gamePaused,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(58.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = BingoColors.Success,
                                    contentColor = Color(0xFF052E16)
                                )
                            ) {
                                Text(
                                    "▶ Rejoin Play-Along (My Card)",
                                    fontSize = 18.sp,
                                    fontWeight = FontWeight.Black
                                )
                            }
                            if (!cast.connected) {
                                Text(
                                    "Reconnect Chromecast to resume Play-Along.",
                                    fontSize = 12.sp,
                                    color = BingoColors.Muted
                                )
                            }
                            Button(
                                onClick = { confirmEndRoundPanel = true },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(48.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = Color(0xFF92400E),
                                    contentColor = Color(0xFFFDE68A)
                                )
                            ) {
                                Text("🏆 End Round", fontSize = 15.sp, fontWeight = FontWeight.Black)
                            }
                        } else {
                            val showResumeBtn = ui.gamePaused || !ui.autoDrawRunning
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Button(
                                    onClick = {
                                        onToggleAutoDrawPlayPause()
                                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                    },
                                    enabled = remaining > 0 || ui.gamePaused,
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(56.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = if (showResumeBtn) BingoColors.Success else Color(0xFFD97706),
                                        contentColor = if (showResumeBtn) Color(0xFF052E16) else Color.White
                                    )
                                ) {
                                    Text(
                                        when {
                                            remaining == 0 && !ui.gamePaused -> "All Drawn"
                                            showResumeBtn -> "▶ Resume"
                                            else -> "⏸ Pause"
                                        },
                                        fontSize = 16.sp,
                                        fontWeight = FontWeight.Black
                                    )
                                }
                                Button(
                                    onClick = { confirmEndRoundPanel = true },
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(56.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = Color(0xFF92400E),
                                        contentColor = Color(0xFFFDE68A)
                                    )
                                ) {
                                    Text("🏆 End Round", fontSize = 15.sp, fontWeight = FontWeight.Black)
                                }
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(BingoColors.Elevated)
                                    .padding(horizontal = 12.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.Center,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    when {
                                        ui.gamePaused && !ui.pauseOverlayVisible -> "⏸ Paused · Board visible to players"
                                        ui.gamePaused -> "⏸ Paused"
                                        ui.autoDrawRunning -> "⏱ Next draw in ${ui.autoDrawRemainingSec}s"
                                        remaining == 0 -> "All labels drawn"
                                        else -> "⏸ Timer paused"
                                    },
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (ui.gamePaused) Color(0xFFFDE68A) else Color(0xFF93C5FD)
                                )
                            }
                            if (ui.gamePaused && ui.pauseOverlayVisible) {
                                OutlinedButton(
                                    onClick = onDismissPauseOverlay,
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFDE68A))
                                ) {
                                    Text("👁 Dismiss Pause Overlay (Show Board)", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                }
                            }
                        }
                    } else {
                        Button(
                            onClick = {
                                if (onDrawNext()) {
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                }
                            },
                            enabled = remaining > 0 && !ui.gamePaused,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(58.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                        ) {
                            Text(
                                when {
                                    ui.gamePaused -> "Game Paused"
                                    remaining == 0 && lib.items.isNotEmpty() -> "All Labels Drawn"
                                    else -> "Draw Next"
                                },
                                fontSize = 20.sp,
                                fontWeight = FontWeight.Black
                            )
                        }
                        if (drawnItems.isNotEmpty()) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    onClick = {
                                        onToggleHostPause()
                                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                    },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(
                                        contentColor = if (ui.gamePaused) BingoColors.Success else Color(0xFFFDE68A)
                                    )
                                ) {
                                    Text(if (ui.gamePaused) "▶ Resume" else "⏸ Pause", fontWeight = FontWeight.Bold)
                                }
                            }
                            if (ui.gamePaused && ui.pauseOverlayVisible) {
                                OutlinedButton(
                                    onClick = onDismissPauseOverlay,
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFDE68A))
                                ) {
                                    Text("👁 Dismiss Pause Overlay (Show Board)", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                }
                            } else if (ui.gamePaused) {
                                Text(
                                    "Paused · Board visible to players",
                                    fontSize = 12.sp,
                                    color = BingoColors.Muted,
                                    textAlign = TextAlign.Center,
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }
                        }
                    }

                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        StatTile("Drawn", drawnItems.size.toString(), Modifier.weight(1f))
                        StatTile("Remaining", remaining.toString(), Modifier.weight(1f))
                        StatTile("Total", lib.items.size.toString(), Modifier.weight(1f))
                    }

                    // Current Call Preview (Image OR Column Gradient)
                    val curColNum = currentKey?.let { part.columnByKey[it] } ?: 1
                    val curColIdx = (curColNum - 1).coerceIn(0, 4)
                    val curColColor = colColors[curColIdx]
                    val curImgUrl = currentItem?.imageRef?.let { resolveAssetUrl(it) }.orEmpty()
                    var imgFailed by remember(currentKey) { mutableStateOf(false) }

                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(
                                if (currentItem != null && (curImgUrl.isBlank() || imgFailed)) {
                                    Brush.linearGradient(listOf(curColColor, curColColor.copy(alpha = 0.55f), Color(0xFF070B15)))
                                } else {
                                    Brush.verticalGradient(listOf(Color(0xFF070B15), Color(0xFF070B15)))
                                }
                            )
                            .border(1.dp, BingoColors.Border, RoundedCornerShape(12.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        if (currentItem == null) {
                            Text(
                                if (ui.playAlongEnabled) "No label drawn yet.\nTap ▶ Play to begin!"
                                else "No label drawn yet.\nTap Draw Next to begin!",
                                color = BingoColors.Muted,
                                textAlign = TextAlign.Center,
                                fontSize = 14.sp
                            )
                        } else {
                            if (curImgUrl.isNotBlank() && !imgFailed) {
                                AsyncImage(
                                    model = curImgUrl,
                                    contentDescription = currentItem.label,
                                    contentScale = ContentScale.Crop,
                                    onError = { imgFailed = true },
                                    modifier = Modifier.fillMaxSize()
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .background(
                                            Brush.verticalGradient(
                                                listOf(Color(0x33000000), Color(0x66000000), Color(0xE0040710))
                                            )
                                        )
                                )
                            }
                            Column(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(14.dp),
                                verticalArrangement = if (curImgUrl.isNotBlank() && !imgFailed) Arrangement.Bottom else Arrangement.Center,
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(curColColor)
                                            .padding(horizontal = 12.dp, vertical = 3.dp)
                                    ) {
                                        Text(
                                            colFull[curColIdx].ifBlank { colShort[curColIdx] },
                                            color = contrastTextFor(curColColor),
                                            fontWeight = FontWeight.Black,
                                            fontSize = 13.sp
                                        )
                                    }
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(Color(0xFF2563EB))
                                            .padding(horizontal = 10.dp, vertical = 3.dp)
                                    ) {
                                        Text("#${currentItem.number}", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    currentItem.label,
                                    color = if (curImgUrl.isNotBlank() && !imgFailed) Color.White else contrastTextFor(curColColor),
                                    fontSize = 24.sp,
                                    fontWeight = FontWeight.Black,
                                    textAlign = TextAlign.Center,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = onUndo,
                            enabled = drawnItems.isNotEmpty(),
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(9.dp)
                        ) { Text("↩ Undo") }

                        OutlinedButton(
                            onClick = { if (drawnItems.isNotEmpty()) confirmReset = true else onReset() },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(9.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                        ) { Text("↻ Reset") }
                    }
                }
            }

            // ==================== 2. PLAY-ALONG HINT (FULL-SCREEN ON PLAY) ====================
            if (ui.playAlongEnabled) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF131C33))
                        .border(1.dp, Color(0xFF253456), RoundedCornerShape(12.dp))
                        .padding(horizontal = 14.dp, vertical = 12.dp)
                ) {
                    Text(
                        "Play-Along Mode is ready! Tap ▶ Play above to switch straight to your full-screen player bingo card and start auto-draws every ${ui.autoDrawSeconds}s.",
                        color = Color(0xFF93C5FD),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        lineHeight = 18.sp
                    )
                }
            }

            // ==================== 3. LOBBY PLAYERS ROSTER (VISIBLE ON CONTROLS SCREEN BEFORE PLAY) ====================
            if (ui.activeSession != null) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                "Joined Players (${ui.lobbyPlayers.size})",
                                fontWeight = FontWeight.ExtraBold,
                                fontSize = 15.5.sp
                            )
                            Text(
                                "Round ${ui.roundNumber}",
                                fontSize = 12.sp,
                                color = BingoColors.Muted,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        if (ui.lobbyPlayers.isEmpty()) {
                            Text(
                                "No players joined yet. Share the QR code or game code ${ui.activeSession.code}.",
                                fontSize = 12.5.sp,
                                color = BingoColors.Muted
                            )
                        } else {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                ui.lobbyPlayers.forEachIndexed { idx, pl ->
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(if (pl.isHost) Color(0xFF1E3A8A) else BingoColors.Elevated)
                                            .border(
                                                1.dp,
                                                if (pl.isHost) Color(0xFF60A5FA) else BingoColors.Border,
                                                RoundedCornerShape(999.dp)
                                            )
                                            .padding(horizontal = 10.dp, vertical = 4.dp)
                                    ) {
                                        Text(
                                            "${idx + 1}. ${pl.displayName} (${pl.cardCount})",
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = BingoColors.Text
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ==================== 4. COLLAPSIBLE PAPER CARD VERIFIER ====================
            if (lib.paperSeeds.isNotEmpty() || lib.paperSeedCount > 0) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Verify Paper Card #", fontWeight = FontWeight.ExtraBold, fontSize = 15.5.sp)
                            OutlinedButton(onClick = onTogglePaperVerifier, shape = RoundedCornerShape(8.dp)) {
                                Text(if (ui.showPaperVerifier) "Hide" else "Open")
                            }
                        }

                        if (ui.showPaperVerifier || ui.verifyResult != null) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                OutlinedTextField(
                                    value = seedInput,
                                    onValueChange = { seedInput = it },
                                    placeholder = { Text("Card Seed (e.g. 482917)") },
                                    singleLine = true,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                                    keyboardActions = KeyboardActions(
                                        onDone = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        },
                                        onNext = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        },
                                        onGo = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        },
                                        onSend = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        }
                                    ),
                                    modifier = Modifier
                                        .weight(1f)
                                        .onPreviewKeyEvent { ev ->
                                            if (ev.key == Key.Enter || ev.key == Key.NumPadEnter) {
                                                if (ev.type == KeyEventType.KeyUp) {
                                                    onVerify(seedInput)
                                                    dismissKeyboard()
                                                }
                                                true
                                            } else {
                                                false
                                            }
                                        }
                                )
                                Button(
                                    onClick = {
                                        onVerify(seedInput)
                                        dismissKeyboard()
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = BingoColors.Success, contentColor = Color(0xFF052E16)),
                                    shape = RoundedCornerShape(10.dp)
                                ) { Text("Verify", fontWeight = FontWeight.Black) }
                            }

                            ui.verifyResult?.let { vr ->
                                val isWin = vr.hasBingo
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(if (isWin) BingoColors.Success.copy(alpha = 0.18f) else BingoColors.Danger.copy(alpha = 0.16f))
                                        .border(1.dp, if (isWin) BingoColors.Success else BingoColors.Danger, RoundedCornerShape(10.dp))
                                        .padding(12.dp)
                                ) {
                                    Column {
                                        val src = vr.sourceLabel?.let { " ($it)" }.orEmpty()
                                        Text(
                                            when {
                                                !vr.isRegistered -> "Unregistered Card #${vr.seed}"
                                                isWin -> "🎉 BINGO! Card #${vr.seed}$src"
                                                else -> "No Bingo — Card #${vr.seed}$src"
                                            },
                                            fontWeight = FontWeight.ExtraBold,
                                            color = if (isWin) Color(0xFFA7F3D0) else Color(0xFFFCA5A5)
                                        )
                                        Text(
                                            when {
                                                !vr.isRegistered -> "This seed is not in the registered paper or phone card ledger."
                                                isWin -> "Winning line(s): ${vr.winningLines.joinToString(", ") { it.name }}"
                                                else -> "${vr.totalMatched} of 25 spaces matched so far."
                                            },
                                            fontSize = 12.5.sp,
                                            color = BingoColors.Text
                                        )
                                        Spacer(Modifier.height(6.dp))
                                        TextButton(onClick = { seedInput = ""; onDismissVerify() }) {
                                            Text("Dismiss Overlay & Clear", color = BingoColors.Muted)
                                        }
                                    }
                                }

                                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                        for (c in 0 until 5) {
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .clip(RoundedCornerShape(5.dp))
                                                    .background(colColors[c])
                                                    .padding(vertical = 3.dp),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Text(colShort[c], color = contrastTextFor(colColors[c]), fontWeight = FontWeight.Black, fontSize = 11.sp)
                                            }
                                        }
                                    }
                                    for (r in 0 until 5) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                            for (c in 0 until 5) {
                                                val cell = vr.card.cells[r * 5 + c]
                                                val bg = when {
                                                    cell.inWinningLine -> BingoColors.Warn.copy(alpha = 0.35f)
                                                    cell.matched -> BingoColors.Success.copy(alpha = 0.28f)
                                                    else -> BingoColors.Bg
                                                }
                                                Box(
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .height(40.dp)
                                                        .clip(RoundedCornerShape(5.dp))
                                                        .background(bg)
                                                        .border(
                                                            1.dp,
                                                            when {
                                                                cell.inWinningLine -> BingoColors.Warn
                                                                cell.matched -> BingoColors.Success
                                                                else -> BingoColors.Border
                                                            },
                                                            RoundedCornerShape(5.dp)
                                                        )
                                                        .padding(2.dp),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Text(
                                                        if (cell.isFree) "FREE" else cell.label,
                                                        fontSize = 9.5.sp,
                                                        maxLines = 2,
                                                        overflow = TextOverflow.Ellipsis,
                                                        textAlign = TextAlign.Center,
                                                        lineHeight = 11.sp
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ==================== 5. COLLAPSIBLE FLASHBOARD ====================
            if (!ui.playAlongEnabled) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("All Labels Board", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                            OutlinedButton(onClick = onToggleFlashboard, shape = RoundedCornerShape(8.dp)) {
                                Text(if (ui.showFlashboard) "Hide" else "Show")
                            }
                        }

                        if (ui.showFlashboard) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(Color.Black)
                                    .padding(6.dp),
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                for (c in 0 until 5) {
                                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                        Box(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(5.dp))
                                                .background(colColors[c])
                                                .padding(vertical = 4.dp),
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Text(colShort[c], color = contrastTextFor(colColors[c]), fontWeight = FontWeight.Black, fontSize = 11.sp, maxLines = 1)
                                        }
                                        part.columns[c].forEach { item ->
                                            val k = BingoPrng.getItemKey(item)
                                            val called = calledSet.contains(k)
                                            val latest = k == currentKey
                                            Box(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(4.dp))
                                                    .background(if (called) colColors[c] else Color.Black)
                                                    .border(
                                                        if (latest) 2.dp else 1.dp,
                                                        if (latest) Color.White else Color(0xFF1F2937),
                                                        RoundedCornerShape(4.dp)
                                                    )
                                                    .padding(horizontal = 4.dp, vertical = 3.dp)
                                            ) {
                                                Text(
                                                    item.label,
                                                    color = if (called) contrastTextFor(colColors[c]) else Color(0xFF8B95A7),
                                                    fontSize = 10.sp,
                                                    fontWeight = if (called) FontWeight.Bold else FontWeight.Normal,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Clip
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ==================== 6. COLLAPSIBLE DRAWN HISTORY ====================
            if (!ui.playAlongEnabled) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text("Drawn History", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                                Text("${drawnItems.size} item(s) · newest first", fontSize = 12.sp, color = BingoColors.Muted)
                            }
                            OutlinedButton(onClick = onToggleHistory, shape = RoundedCornerShape(8.dp)) {
                                Text(if (ui.showHistory) "Hide" else "Show")
                            }
                        }

                        if (ui.showHistory) {
                            if (drawnItems.isEmpty()) {
                                Text("No labels drawn yet.", color = BingoColors.Muted, fontSize = 13.sp)
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    for (i in drawnItems.indices.reversed()) {
                                        val it = drawnItems[i]
                                        val k = BingoPrng.getItemKey(it)
                                        val cIdx = ((part.columnByKey[k] ?: 1) - 1).coerceIn(0, 4)
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(8.dp))
                                                .background(BingoColors.Elevated)
                                                .border(
                                                    1.dp,
                                                    if (i == drawnItems.lastIndex) BingoColors.Primary else BingoColors.Border,
                                                    RoundedCornerShape(8.dp)
                                                )
                                                .padding(horizontal = 10.dp, vertical = 7.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            Text("#${i + 1}", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = BingoColors.Muted)
                                            Box(
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(999.dp))
                                                    .background(colColors[cIdx])
                                                    .padding(horizontal = 8.dp, vertical = 1.dp)
                                            ) {
                                                Text(colShort[cIdx], color = contrastTextFor(colColors[cIdx]), fontWeight = FontWeight.Black, fontSize = 11.sp)
                                            }
                                            Text(it.label, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.5.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ==================== 7. PHONE DIGITAL CARDS (GAME CODE) ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("📱 Phone Digital Cards (Game Code)", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                    val sess = ui.activeSession
                    if (sess == null) {
                        Button(
                            onClick = { onPublishCode(false) },
                            enabled = !ui.busy,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.Share, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Publish Game Code & Show QR", fontWeight = FontWeight.Bold)
                        }
                    } else {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(BingoColors.Bg)
                                .border(1.5.dp, BingoColors.Primary.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
                                .padding(14.dp)
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column {
                                        Text("ACTIVE CODE", fontSize = 11.sp, color = BingoColors.Muted, fontWeight = FontWeight.Bold)
                                        Text(
                                            sess.code,
                                            fontSize = 30.sp,
                                            fontWeight = FontWeight.Black,
                                            fontFamily = FontFamily.Monospace,
                                            letterSpacing = 4.sp,
                                            color = Color(0xFF93C5FD)
                                        )
                                    }
                                    Button(onClick = { onShowQr(true) }, shape = RoundedCornerShape(9.dp)) {
                                        Icon(Icons.Default.Share, null, Modifier.size(18.dp))
                                        Spacer(Modifier.width(4.dp))
                                        Text("Show QR")
                                    }
                                }
                                Text(
                                    "${ui.sessionSeedCounts.mobile} phone card(s) · ${maxOf(ui.sessionSeedCounts.paper, lib.paperSeeds.size)} paper card(s) · ${if (sess.started || drawnItems.isNotEmpty()) "Locked (Started)" else "Open for Joins"}",
                                    fontSize = 12.sp,
                                    color = BingoColors.Muted
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(
                                        onClick = { confirmNewCode = true },
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(9.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCD34D))
                                    ) { Text("🎲 New Code") }

                                    OutlinedButton(
                                        onClick = { confirmEndCode = true },
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(9.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                                    ) { Text("✕ End Code") }
                                }
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
        }
    }

    // Confirmations
    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text("Start New Game?") },
            text = { Text("Clear all ${drawnItems.size} drawn labels and reset this round?") },
            confirmButton = {
                TextButton(onClick = { confirmReset = false; onReset() }) {
                    Text("Reset Round", color = BingoColors.Danger, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmReset = false }) { Text("Cancel") } }
        )
    }

    if (confirmEndRoundPanel) {
        AlertDialog(
            onDismissRequest = { confirmEndRoundPanel = false },
            title = { Text("End Current Round?") },
            text = { Text("This stops timed draws and displays the Round Summary on the TV. Your Chromecast stays connected.") },
            confirmButton = {
                TextButton(onClick = { confirmEndRoundPanel = false; onEndRoundWithTrophy() }) {
                    Text("🏆 End Round", color = Color(0xFFFBBF24), fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmEndRoundPanel = false }) { Text("Cancel") } }
        )
    }

    if (confirmNewCode && ui.activeSession != null) {
        AlertDialog(
            onDismissRequest = { confirmNewCode = false },
            title = { Text("Generate New Game Code?") },
            text = {
                Text("This will END session ${ui.activeSession.code}, invalidate all phone cards issued under ${ui.activeSession.code}, and reset drawn items to 0.")
            },
            confirmButton = {
                TextButton(onClick = { confirmNewCode = false; onPublishCode(true) }) {
                    Text("New Code", color = BingoColors.Warn, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmNewCode = false }) { Text("Cancel") } }
        )
    }

    if (confirmEndCode && ui.activeSession != null) {
        AlertDialog(
            onDismissRequest = { confirmEndCode = false },
            title = { Text("End Game Code ${ui.activeSession.code}?") },
            text = { Text("Phone cards issued for ${ui.activeSession.code} will no longer verify.") },
            confirmButton = {
                TextButton(onClick = { confirmEndCode = false; onEndCode(ui.activeSession.code) }) {
                    Text("End Code", color = BingoColors.Danger, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmEndCode = false }) { Text("Cancel") } }
        )
    }

    // Full-screen QR Code Modal Sheet
    if (ui.showQrSheet && ui.activeSession != null) {
        val code = ui.activeSession.code
        val joinUrl = buildJoinUrl(code)
        val qrBitmap = remember(joinUrl) { QrBitmapGenerator.generate(joinUrl, 720) }

        ModalBottomSheet(
            onDismissRequest = { onShowQr(false) },
            containerColor = BingoColors.Card
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 24.dp, vertical = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(lib.name, color = Color(0xFF93C5FD), fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Text("Scan to Get Your Bingo Card", fontWeight = FontWeight.ExtraBold, fontSize = 20.sp)
                if (qrBitmap != null) {
                    Box(
                        modifier = Modifier
                            .size(250.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color.White)
                            .padding(10.dp)
                    ) {
                        Image(
                            bitmap = qrBitmap.asImageBitmap(),
                            contentDescription = "Join QR Code $code",
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                }
                Text(
                    code,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 38.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = 6.sp,
                    color = Color(0xFFFBBF24)
                )
                Text(joinUrl, fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = BingoColors.Muted, textAlign = TextAlign.Center)
                Button(onClick = { onShowQr(false) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Done")
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    // Unified Game, Play-Along & TV Display Settings Sheet
    if (ui.showCastSettingsSheet) {
        val ds = ui.displaySettings
        val isPro = ui.user?.isPro == true
        var priceText by remember(ds.cardPriceCents) {
            mutableStateOf(
                if (ds.cardPriceCents <= 0) "0.00"
                else String.format(Locale.US, "%.2f", ds.cardPriceCents / 100.0)
            )
        }
        val gameAlreadyStarted = ui.drawnKeys.isNotEmpty() || (ui.activeSession?.started == true)
        val alreadySeatedAsHost = ui.lobbyPlayers.any { it.isHost }
        val playAlongEligible = ds.cardPriceCents == 0 && cast.connected && (!gameAlreadyStarted || alreadySeatedAsHost)

        ModalBottomSheet(
            onDismissRequest = { onShowCastSettings(false) },
            containerColor = BingoColors.Card
        ) {
            val sheetView = LocalView.current
            val sheetFocusManager = LocalFocusManager.current
            val sheetKeyboardController = LocalSoftwareKeyboardController.current
            val sheetDismissKeyboard = {
                sheetFocusManager.clearFocus(force = true)
                sheetKeyboardController?.hide()
                val imm = sheetView.context.getSystemService(Context.INPUT_METHOD_SERVICE)
                    as? InputMethodManager
                imm?.hideSoftInputFromWindow(sheetView.windowToken, 0)
                imm?.hideSoftInputFromWindow(sheetView.rootView.windowToken, 0)
                sheetView.clearFocus()
            }
            val commitPrice = {
                val parsed = priceText.toDoubleOrNull() ?: 0.0
                val cents = if (parsed <= 0.0) 0 else (parsed * 100).roundToInt().coerceIn(100, 50000)
                priceText = String.format(Locale.US, "%.2f", cents / 100.0)
                onUpdateGamePricing(cents, ds.maxCardsPerPlayer)
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Text("Game & TV Display Settings", fontWeight = FontWeight.ExtraBold, fontSize = 18.sp)

                // ---- SECTION A: GAME SETTINGS ----
                Text("GAME SETTINGS", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))

                // Max Cards per Player stepper (1..20)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Max Cards per Player", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { onUpdateGamePricing(ds.cardPriceCents, ds.maxCardsPerPlayer - 1) },
                            enabled = ds.maxCardsPerPlayer > 1,
                            shape = RoundedCornerShape(8.dp)
                        ) { Text("−") }
                        Text(
                            ds.maxCardsPerPlayer.toString(),
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Black,
                            fontSize = 16.sp
                        )
                        OutlinedButton(
                            onClick = { onUpdateGamePricing(ds.cardPriceCents, ds.maxCardsPerPlayer + 1) },
                            enabled = ds.maxCardsPerPlayer < 20,
                            shape = RoundedCornerShape(8.dp)
                        ) { Text("+") }
                    }
                }

                // Price per Card
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Price per Card (USD)", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    if (!isPro) {
                        Text(
                            "\$0.00 (Free)",
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = BingoColors.Text
                        )
                    } else {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            FilterChip(
                                selected = ds.cardPriceCents == 0,
                                onClick = {
                                    priceText = "0.00"
                                    onUpdateGamePricing(0, ds.maxCardsPerPlayer)
                                },
                                label = { Text("Free (\$0.00)") }
                            )
                            OutlinedTextField(
                                value = priceText,
                                onValueChange = { priceText = it },
                                prefix = { Text("$") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                                keyboardActions = KeyboardActions(
                                    onDone = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    },
                                    onNext = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    },
                                    onGo = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    },
                                    onSend = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    }
                                ),
                                modifier = Modifier
                                    .weight(1f)
                                    .onPreviewKeyEvent { ev ->
                                        if (ev.key == Key.Enter || ev.key == Key.NumPadEnter) {
                                            if (ev.type == KeyEventType.KeyUp) {
                                                commitPrice()
                                                sheetDismissKeyboard()
                                            }
                                            true
                                        } else {
                                            false
                                        }
                                    }
                            )
                            Button(
                                onClick = {
                                    commitPrice()
                                    sheetDismissKeyboard()
                                },
                                shape = RoundedCornerShape(9.dp)
                            ) { Text("Set") }
                        }
                    }
                }

                // ---- SECTION B: TIMED DRAWS & PLAY-ALONG ----
                HorizontalDivider(color = BingoColors.Border)
                Text("TIMED DRAWS & PLAY-ALONG", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Timed Draws",
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp
                        )
                        if (ui.playAlongEnabled) {
                            Text("Always on while playing along.", fontSize = 12.sp, color = BingoColors.Muted)
                        }
                    }
                    Switch(
                        checked = ui.timedDrawsEnabled || ui.playAlongEnabled,
                        onCheckedChange = onSetTimedDrawsEnabled,
                        enabled = !ui.playAlongEnabled
                    )
                }

                if (ui.timedDrawsEnabled || ui.playAlongEnabled) {
                    var autoSlider by remember(ui.autoDrawSeconds) {
                        mutableStateOf(ui.autoDrawSeconds.coerceIn(5, 60).toFloat())
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            "Auto-Draw Timer · ${autoSlider.roundToInt()}s",
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.5.sp,
                            color = BingoColors.Text
                        )
                        Slider(
                            value = autoSlider,
                            onValueChange = { autoSlider = it },
                            onValueChangeFinished = { onSetAutoDrawSeconds(autoSlider.roundToInt().coerceIn(5, 60)) },
                            valueRange = 5f..60f,
                            steps = 10
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(5, 15, 30, 60).forEach { preset ->
                                FilterChip(
                                    selected = ui.autoDrawSeconds == preset,
                                    onClick = {
                                        autoSlider = preset.toFloat()
                                        onSetAutoDrawSeconds(preset)
                                    },
                                    label = { Text("${preset}s") }
                                )
                            }
                        }
                    }
                }

                val hostNameLocked = ui.playAlongEnabled
                if (playAlongEligible || ui.playAlongEnabled) {
                    OutlinedTextField(
                        value = ui.hostPlayerName,
                        onValueChange = { onSetHostPlayerName(it.take(40)) },
                        label = { Text("Your Player Name") },
                        enabled = !hostNameLocked,
                        supportingText = if (hostNameLocked) {
                            { Text("To change it, turn off \"I want to play too\" and rejoin.") }
                        } else null,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(
                            onDone = { sheetDismissKeyboard() },
                            onNext = { sheetDismissKeyboard() },
                            onGo = { sheetDismissKeyboard() },
                            onSend = { sheetDismissKeyboard() }
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .onPreviewKeyEvent { ev ->
                                if (ev.key == Key.Enter || ev.key == Key.NumPadEnter) {
                                    if (ev.type == KeyEventType.KeyUp) {
                                        sheetDismissKeyboard()
                                    }
                                    true
                                } else {
                                    false
                                }
                            }
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "I want to play too",
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp
                        )
                        if (!playAlongEligible && !ui.playAlongEnabled) {
                            val reason = when {
                                gameAlreadyStarted ->
                                    "Cannot join after the game has started."
                                !cast.connected && ds.cardPriceCents > 0 ->
                                    "Cast to a screen and set price to Free to enable."
                                !cast.connected ->
                                    "Cast to an audience screen to enable."
                                else ->
                                    "Only available for free games (\$0.00)."
                            }
                            Text(reason, fontSize = 12.sp, color = BingoColors.Muted)
                        } else if (!ui.playAlongEnabled && ui.hostPlayerName.isBlank()) {
                            Text("Enter your name above to join.", fontSize = 12.sp, color = BingoColors.Muted)
                        }
                    }
                    Switch(
                        checked = ui.playAlongEnabled,
                        onCheckedChange = onSetPlayAlongEnabled,
                        enabled = (playAlongEligible && (ui.hostPlayerName.isNotBlank() || alreadySeatedAsHost)) || ui.playAlongEnabled
                    )
                }

                // ---- SECTION C: TV DISPLAY SETTINGS ----
                HorizontalDivider(color = BingoColors.Border)
                Text("TV DISPLAY SETTINGS", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))

                Text("Stage Theme", fontWeight = FontWeight.Bold, fontSize = 13.5.sp, color = BingoColors.Text)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("dark" to "Dark", "light" to "Light", "hall" to "Bingo Hall").forEach { (id, lbl) ->
                        Button(
                            onClick = { onUpdateDisplaySettings { it.copy(theme = id) } },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (ds.theme == id) BingoColors.Primary else BingoColors.Elevated
                            ),
                            shape = RoundedCornerShape(9.dp)
                        ) { Text(lbl, fontSize = 12.5.sp) }
                    }
                }

                var sliderScale by remember(ds.boardFontScale) {
                    mutableStateOf(ds.boardFontScale.toFloat().coerceIn(0.5f, 2.0f))
                }
                val pct = (sliderScale * 100).roundToInt()
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        "Flashboard Font Size · $pct%",
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.5.sp,
                        color = BingoColors.Text
                    )
                    Slider(
                        value = sliderScale,
                        onValueChange = { v ->
                            sliderScale = ((v * 20).roundToInt() / 20f).coerceIn(0.5f, 2.0f)
                        },
                        onValueChangeFinished = {
                            val snapped = (sliderScale * 20).roundToInt() / 20.0
                            onUpdateDisplaySettings { it.copy(boardFontScale = snapped) }
                        },
                        valueRange = 0.5f..2.0f
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Enable BINGO Flash on TV", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    Switch(
                        checked = ds.enableBingoFlash,
                        onCheckedChange = { enabled ->
                            onUpdateDisplaySettings { it.copy(enableBingoFlash = enabled) }
                        }
                    )
                }

                Button(onClick = { onShowCastSettings(false) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Close")
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun StatTile(label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(BingoColors.Elevated)
            .border(1.dp, BingoColors.Border, RoundedCornerShape(10.dp))
            .padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(value, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace)
        Text(label.uppercase(), fontSize = 10.sp, color = BingoColors.Muted, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun CastConnectedIcon(
    connected: Boolean,
    modifier: Modifier = Modifier
) {
    val activeColor = if (connected) Color(0xFF60A5FA) else Color(0xFF94A3B8)
    Canvas(modifier = modifier.size(24.dp)) {
        val strokeW = size.width * 0.085f
        val corner = CornerRadius(size.width * 0.10f, size.width * 0.10f)
        // Outer TV frame
        drawRoundRect(
            color = activeColor,
            topLeft = Offset(size.width * 0.06f, size.height * 0.16f),
            size = Size(size.width * 0.88f, size.height * 0.68f),
            cornerRadius = corner,
            style = Stroke(width = strokeW)
        )
        // Filled inner screen when connected
        if (connected) {
            drawRoundRect(
                color = activeColor.copy(alpha = 0.85f),
                topLeft = Offset(size.width * 0.18f, size.height * 0.28f),
                size = Size(size.width * 0.64f, size.height * 0.44f),
                cornerRadius = CornerRadius(size.width * 0.04f, size.width * 0.04f)
            )
        }
        // Cast corner waves (bottom-left)
        val dotRadius = size.width * 0.06f
        val origin = Offset(size.width * 0.08f, size.height * 0.86f)
        drawCircle(
            color = if (connected) Color(0xFF0B1020) else activeColor,
            radius = dotRadius * 1.9f,
            center = origin
        )
        drawCircle(color = activeColor, radius = dotRadius, center = origin)
        drawArc(
            color = activeColor,
            startAngle = -90f,
            sweepAngle = 90f,
            useCenter = false,
            topLeft = Offset(origin.x - size.width * 0.22f, origin.y - size.width * 0.22f),
            size = Size(size.width * 0.44f, size.width * 0.44f),
            style = Stroke(width = strokeW * 0.85f)
        )
        drawArc(
            color = activeColor,
            startAngle = -90f,
            sweepAngle = 90f,
            useCenter = false,
            topLeft = Offset(origin.x - size.width * 0.36f, origin.y - size.width * 0.36f),
            size = Size(size.width * 0.72f, size.width * 0.72f),
            style = Stroke(width = strokeW * 0.85f)
        )
    }
}

@Composable
private fun PlayAlongPlayerView(
    ui: CallerUiState,
    cast: CastUiState,
    libName: String,
    libItems: List<party.ultimatebingo.caller.core.BingoItem>,
    hasFreeSpace: Boolean,
    colShort: List<String>,
    colColors: List<Color>,
    drawnCount: Int,
    minDrawsForBingo: Int,
    onToggleHostCardDaub: (Long, String) -> Unit,
    onSubmitHostBingo: () -> Unit,
    onKeepPlayingAfterBingo: () -> Unit,
    onEndRoundWithTrophy: () -> Unit,
    onToggleHostPause: () -> Unit,
    onDismissPauseOverlay: () -> Unit,
    onExitPlayAlongSeat: () -> Unit,
    onDisconnectAndEndPlayAlong: () -> Unit,
    onExitPlayAlongToPanel: () -> Unit
) {
    val pBg = Color(0xFF0B1020)
    val pSurface = Color(0xFF131C33)
    val pBorder = Color(0xFF253456)
    val dauberFill = Color(0x6BE11D48) // rgba(225, 29, 72, 0.42)
    val dauberRing = Color(0xFFE11D48)

    var selectedCardIdx by remember(ui.hostSeeds) { mutableStateOf(0) }
    var showCastDisconnectConfirm by remember { mutableStateOf(false) }
    var showEndRoundConfirm by remember { mutableStateOf(false) }
    var showExitSeatConfirm by remember { mutableStateOf(false) }

    // Intercept system Back button so host cannot accidentally leave mid-round
    BackHandler(enabled = true) {
        if (ui.postBingoWinner == null) {
            showCastDisconnectConfirm = true
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(pBg)
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
        // ==================== MINIMAL TOP HEADER (ONLY CAST BUTTON) ====================
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(pSurface)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                ui.activeSession?.code?.let { code ->
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0x333B82F6))
                            .border(1.dp, Color(0x8C60A5FA), RoundedCornerShape(999.dp))
                            .padding(horizontal = 10.dp, vertical = 4.dp)
                    ) {
                        Text(
                            text = code,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Black,
                            letterSpacing = 1.sp,
                            color = Color(0xFF93C5FD)
                        )
                    }
                }
                Text(
                    text = libName,
                    color = Color(0xFFF8FAFC),
                    fontSize = 15.sp,
                    fontWeight = FontWeight.ExtraBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            // Right action: Intercepted Cast Button
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(if (cast.connected) Color(0x283B82F6) else Color.Transparent)
                    .border(
                        width = if (cast.connected) 1.dp else 0.dp,
                        color = if (cast.connected) Color(0x7060A5FA) else Color.Transparent,
                        shape = CircleShape
                    )
                    .clickable { showCastDisconnectConfirm = true },
                contentAlignment = Alignment.Center
            ) {
                CastConnectedIcon(connected = cast.connected)
            }
        }
        HorizontalDivider(color = pBorder, thickness = 1.dp)

        // ==================== COMPACT HOST CONTROLS BAR ====================
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color(0xFF0F172A))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (ui.gamePaused) Color(0xFF065F46) else Color(0x33F59E0B))
                        .border(
                            1.dp,
                            if (ui.gamePaused) Color(0xFF34D399) else Color(0x99F59E0B),
                            RoundedCornerShape(999.dp)
                        )
                        .clickable { onToggleHostPause() }
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = if (ui.gamePaused) "▶ Resume" else "⏸ Pause",
                        color = if (ui.gamePaused) Color(0xFFA7F3D0) else Color(0xFFFDE68A),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.ExtraBold
                    )
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0x26D97706))
                        .border(1.dp, Color(0x99F59E0B), RoundedCornerShape(999.dp))
                        .clickable { showEndRoundConfirm = true }
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "🏆 End Round",
                        color = Color(0xFFFDE68A),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.ExtraBold
                    )
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0x2694A3B8))
                        .border(1.dp, Color(0x6694A3B8), RoundedCornerShape(999.dp))
                        .clickable { showExitSeatConfirm = true }
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "Exit",
                        color = Color(0xFFE2E8F0),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.ExtraBold
                    )
                }
            }

            if (ui.gamePaused && ui.pauseOverlayVisible) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color(0x26F59E0B))
                        .border(1.dp, Color(0x99FBBF24), RoundedCornerShape(10.dp))
                        .clickable { onDismissPauseOverlay() }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "👁 Dismiss Pause Overlay (Show Board)",
                        color = Color(0xFFFDE68A),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.ExtraBold,
                        textAlign = TextAlign.Center
                    )
                }
            } else if (ui.gamePaused) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0x1F94A3B8))
                        .padding(horizontal = 12.dp, vertical = 5.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "Paused · Board visible to players",
                        color = Color(0xFFCBD5E1),
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }
        HorizontalDivider(color = pBorder, thickness = 1.dp)

        // ==================== CENTER PLAYER CARD STAGE ====================
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 14.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            if (ui.hostSeeds.isEmpty()) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(24.dp)
                ) {
                    CircularProgressIndicator(color = Color(0xFF60A5FA))
                    Text(
                        "Dealing your bingo card…",
                        color = Color(0xFF94A3B8),
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            } else {
                // Multi-card switcher tabs (Card 1, Card 2, ...) — NO card IDs or dauber pickers
                if (ui.hostSeeds.size > 1) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)
                    ) {
                        ui.hostSeeds.forEachIndexed { idx, seed ->
                            val isSelected = selectedCardIdx == idx
                            val isWon = seed in ui.hostWonSeeds
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(if (isSelected) Color(0xFF2563EB) else Color(0xFF1A2642))
                                    .border(
                                        1.dp,
                                        if (isWon) Color(0xFFFBBF24) else if (isSelected) Color(0xFF93C5FD) else pBorder,
                                        RoundedCornerShape(999.dp)
                                    )
                                    .clickable { selectedCardIdx = idx }
                                    .padding(horizontal = 14.dp, vertical = 6.dp)
                            ) {
                                Text(
                                    text = if (isWon) "🏆 Card ${idx + 1}" else "Card ${idx + 1}",
                                    color = if (isWon) Color(0xFFFDE68A) else if (isSelected) Color.White else Color(0xFFCBD5E1),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                }

                val safeIdx = selectedCardIdx.coerceIn(0, ui.hostSeeds.lastIndex)
                val activeSeed = ui.hostSeeds[safeIdx]
                val card = remember(libItems, activeSeed, hasFreeSpace) {
                    runCatching {
                        BingoPrng.generateCardFromSeed(libItems, activeSeed, freeSpace = hasFreeSpace)
                    }.getOrNull()
                }
                val daubedSet = ui.hostDaubedKeysBySeed[activeSeed].orEmpty()

                if (card != null) {
                    // White Bingo Card Sheet matching play.css + card-renderer.js
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .shadow(18.dp, RoundedCornerShape(6.dp))
                            .clip(RoundedCornerShape(6.dp))
                            .background(Color.White)
                            .border(2.dp, Color(0xFF1E293B), RoundedCornerShape(6.dp))
                            .padding(horizontal = 10.dp, vertical = 12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        // Bold Uppercase Library Title Banner
                        Text(
                            text = libName.uppercase(),
                            color = Color(0xFF0F172A),
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Black,
                            letterSpacing = 1.sp,
                            textAlign = TextAlign.Center,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 10.dp)
                        )

                        // 5-Column Header Strip (exact library colors + high-contrast text)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(1.dp, Color(0xFF334155))
                        ) {
                            for (c in 0 until 5) {
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .background(colColors[c])
                                        .border(0.5.dp, Color(0xFF334155))
                                        .padding(vertical = 8.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = colShort[c].uppercase(),
                                        color = contrastTextFor(colColors[c]),
                                        fontWeight = FontWeight.Black,
                                        fontSize = 15.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Clip
                                    )
                                }
                            }
                        }

                        // Crisp 5×5 Square Cell Grid with Crimson Circular Dauber Stamp + WINNER Overlay
                        val activeCardWon = activeSeed in ui.hostWonSeeds
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(1f)
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .border(1.dp, Color(0xFF334155))
                            ) {
                                for (r in 0 until 5) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .weight(1f)
                                    ) {
                                        for (c in 0 until 5) {
                                            val cell = card.cells[r * 5 + c]
                                            val isDaubed = cell.isFree || daubedSet.contains(cell.key)
                                            val cellLabel = if (cell.isFree) "FREE" else cell.label
                                            val dynamicFontSize = when {
                                                cell.isFree -> 12.sp
                                                cellLabel.length <= 7 -> 11.5.sp
                                                cellLabel.length <= 14 -> 10.sp
                                                cellLabel.length <= 24 -> 9.sp
                                                else -> 8.sp
                                            }
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .fillMaxSize()
                                                    .background(if (cell.isFree) Color(0xFFDBEAFE) else Color.White)
                                                    .border(0.75.dp, Color(0xFF334155))
                                                    .clickable(enabled = !cell.isFree && !activeCardWon) {
                                                        onToggleHostCardDaub(activeSeed, cell.key)
                                                    }
                                                    .padding(3.dp),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Text(
                                                    text = cellLabel,
                                                    color = if (cell.isFree) Color(0xFF1E3A8A) else Color(0xFF0F172A),
                                                    fontSize = dynamicFontSize,
                                                    fontWeight = if (cell.isFree) FontWeight.Black else FontWeight.SemiBold,
                                                    textAlign = TextAlign.Center,
                                                    lineHeight = (dynamicFontSize.value + 1.5f).sp,
                                                    maxLines = 4,
                                                    overflow = TextOverflow.Ellipsis
                                                )

                                                // Translucent crimson circular dauber stamp overlay matching play.css
                                                if (isDaubed) {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxSize(0.74f)
                                                            .aspectRatio(1f)
                                                            .clip(CircleShape)
                                                            .background(dauberFill)
                                                            .border(2.5.dp, dauberRing, CircleShape)
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            if (activeCardWon) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .zIndex(2f)
                                        .background(Color(0x52064E3B))
                                        .border(4.dp, Color(0xFFFBBF24)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .rotate(-16f)
                                            .shadow(12.dp, RoundedCornerShape(14.dp))
                                            .clip(RoundedCornerShape(14.dp))
                                            .background(
                                                Brush.linearGradient(
                                                    listOf(Color(0xF5F59E0B), Color(0xF5059669))
                                                )
                                            )
                                            .border(3.5.dp, Color(0xFFFEF3C7), RoundedCornerShape(14.dp))
                                            .padding(horizontal = 26.dp, vertical = 12.dp)
                                    ) {
                                        Text(
                                            text = "🏆 WINNER",
                                            color = Color.White,
                                            fontSize = 28.sp,
                                            fontWeight = FontWeight.Black,
                                            letterSpacing = 2.5.sp
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // ==================== FOOTER: BIG BINGO! BUTTON + STATUS BANNER ====================
        HorizontalDivider(color = pBorder, thickness = 1.dp)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(pSurface)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            val allHostCardsWon = ui.hostSeeds.isNotEmpty() && ui.hostSeeds.all { it in ui.hostWonSeeds }
            val alreadyClaimedThisDraw = drawnCount <= ui.hostLastClaimedDraw
            val canClaimBingo = drawnCount >= minDrawsForBingo &&
                !ui.gamePaused &&
                !allHostCardsWon &&
                !alreadyClaimedThisDraw &&
                ui.hostPlayerToken != null &&
                ui.activeClaimBanner == null &&
                ui.postBingoWinner == null

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp)
                    .alpha(if (canClaimBingo) 1f else 0.42f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        if (canClaimBingo) {
                            Brush.linearGradient(listOf(Color(0xFFF59E0B), Color(0xFFEA580C)))
                        } else {
                            Brush.linearGradient(listOf(Color(0xFF334155), Color(0xFF1E293B)))
                        }
                    )
                    .border(
                        width = 2.dp,
                        color = if (canClaimBingo) Color(0xD9FBBF24) else Color(0xFF475569),
                        shape = RoundedCornerShape(14.dp)
                    )
                    .clickable(enabled = canClaimBingo, onClick = onSubmitHostBingo),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = when {
                        ui.gamePaused -> "Game Paused"
                        allHostCardsWon -> "🏆 ALL CARDS WON"
                        drawnCount < minDrawsForBingo -> "BINGO! (Unlocks at draw #$minDrawsForBingo)"
                        alreadyClaimedThisDraw -> "Claimed on draw #$drawnCount"
                        else -> "BINGO!"
                    },
                    color = if (canClaimBingo) Color.White else Color(0xFF94A3B8),
                    fontSize = if (canClaimBingo) 21.sp else 14.5.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = if (canClaimBingo) 1.sp else 0.4.sp
                )
            }

            ui.activeClaimBanner?.let { banner ->
                val isFalseAlarm = banner.contains("No Bingo", ignoreCase = true)
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isFalseAlarm) Color(0x33EF4444) else Color(0x2EF59E0B))
                        .border(
                            1.dp,
                            if (isFalseAlarm) Color(0xB3F87171) else Color(0xA6FBBF24),
                            RoundedCornerShape(10.dp)
                        )
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = banner,
                        color = if (isFalseAlarm) Color(0xFFFCA5A5) else Color(0xFFFDE68A),
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.ExtraBold,
                        textAlign = TextAlign.Center
                    )
                }
            }
        }
    }

    // ==================== EXIT PLAY-ALONG SEAT CONFIRMATION DIALOG ====================
    if (showExitSeatConfirm) {
        AlertDialog(
            onDismissRequest = { showExitSeatConfirm = false },
            containerColor = Color(0xFF131C33),
            title = {
                Text(
                    "Exit Play-Along?",
                    color = Color(0xFFF8FAFC),
                    fontWeight = FontWeight.ExtraBold
                )
            },
            text = {
                Text(
                    "You'll return to Host Controls and your name will leave the active player list. Timed draws will keep running, and any wins you already earned will still count on the Champion Trophy board.",
                    color = Color(0xFFCBD5E1),
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showExitSeatConfirm = false
                        onExitPlayAlongSeat()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                ) {
                    Text("Exit to Controls", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showExitSeatConfirm = false }) {
                    Text("Keep Playing", color = Color(0xFF93C5FD), fontWeight = FontWeight.SemiBold)
                }
            }
        )
    }

    // ==================== END ROUND CONFIRMATION DIALOG (KEEPS CAST CONNECTED) ====================
    if (showEndRoundConfirm) {
        AlertDialog(
            onDismissRequest = { showEndRoundConfirm = false },
            containerColor = Color(0xFF131C33),
            title = {
                Text(
                    "End Current Round?",
                    color = Color(0xFFF8FAFC),
                    fontWeight = FontWeight.ExtraBold
                )
            },
            text = {
                Text(
                    "This will stop the auto-draw timer, display the Round Summary on the TV, and return you to the Control Panel. Your Chromecast will stay connected.",
                    color = Color(0xFFCBD5E1),
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showEndRoundConfirm = false
                        onEndRoundWithTrophy()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706))
                ) {
                    Text("🏆 End Round", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showEndRoundConfirm = false }) {
                    Text("Keep Playing", color = Color(0xFF93C5FD), fontWeight = FontWeight.SemiBold)
                }
            }
        )
    }

    // ==================== CAST DISCONNECT WARNING DIALOG ====================
    if (showCastDisconnectConfirm) {
        AlertDialog(
            onDismissRequest = { showCastDisconnectConfirm = false },
            containerColor = Color(0xFF131C33),
            title = {
                Text(
                    "Disconnect Audience Screen?",
                    color = Color(0xFFF8FAFC),
                    fontWeight = FontWeight.ExtraBold
                )
            },
            text = {
                Text(
                    "Disconnecting Cast right now will make the audience screen vanish and end the current game.",
                    color = Color(0xFFCBD5E1),
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showCastDisconnectConfirm = false
                        onDisconnectAndEndPlayAlong()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = BingoColors.Danger)
                ) {
                    Text("Disconnect & End Game", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCastDisconnectConfirm = false }) {
                    Text("Keep Playing", color = Color(0xFF93C5FD), fontWeight = FontWeight.Bold)
                }
            }
        )
    }

    // ==================== UNEXPECTED CAST DISCONNECT BLOCKING DIALOG ====================
    if (ui.castDisconnectBanner != null && !cast.connected && ui.postBingoWinner == null) {
        Dialog(
            onDismissRequest = {},
            properties = DialogProperties(
                dismissOnBackPress = false,
                dismissOnClickOutside = false
            )
        ) {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF131C33)),
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.5.dp, BingoColors.Warn, RoundedCornerShape(18.dp))
            ) {
                Column(
                    modifier = Modifier.padding(22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Text(
                        "Audience Screen Disconnected",
                        color = Color(0xFFFDE68A),
                        fontSize = 19.sp,
                        fontWeight = FontWeight.Black,
                        textAlign = TextAlign.Center
                    )
                    Text(
                        "Cast lost connection, so auto-draw is paused. Reconnect to your TV to keep playing, or return to the Control Panel.",
                        color = Color(0xFFCBD5E1),
                        fontSize = 13.5.sp,
                        textAlign = TextAlign.Center,
                        lineHeight = 19.sp
                    )
                    NativeCastButton()
                    Button(
                        onClick = onExitPlayAlongToPanel,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                    ) {
                        Text("Return to Control Panel", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }

    // ==================== BLOCKING POST-BINGO MODAL OVERLAY ====================
    ui.postBingoWinner?.let { win ->
        Dialog(
            onDismissRequest = {},
            properties = DialogProperties(
                dismissOnBackPress = false,
                dismissOnClickOutside = false,
                usePlatformDefaultWidth = false
            )
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xD9020617))
                    .padding(24.dp),
                contentAlignment = Alignment.Center
            ) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF064E3B)),
                    shape = RoundedCornerShape(22.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(2.dp, BingoColors.Success, RoundedCornerShape(22.dp))
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 24.dp, vertical = 28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        Text(
                            "🎉 BINGO!",
                            fontSize = 36.sp,
                            fontWeight = FontWeight.Black,
                            color = Color(0xFFECFDF5),
                            textAlign = TextAlign.Center
                        )
                        Text(
                            if (win.winningCards.size > 1) "${win.playerName.uppercase()} — ${win.winningCards.size} Winning Cards!"
                            else win.playerName.uppercase(),
                            fontSize = 24.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = Color(0xFFFDE68A),
                            textAlign = TextAlign.Center
                        )
                        if (win.linesText.isNotBlank()) {
                            Text(
                                win.linesText,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color(0xFFA7F3D0),
                                textAlign = TextAlign.Center
                            )
                        }
                        Spacer(Modifier.height(6.dp))
                        Button(
                            onClick = onKeepPlayingAfterBingo,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(54.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                        ) {
                            Text("▶ Continue Playing", fontSize = 17.sp, fontWeight = FontWeight.Black)
                        }
                        Button(
                            onClick = onEndRoundWithTrophy,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(54.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706))
                        ) {
                            Text("🏆 End Round", fontSize = 17.sp, fontWeight = FontWeight.Black)
                        }
                    }
                }
            }
        }
    }
}
