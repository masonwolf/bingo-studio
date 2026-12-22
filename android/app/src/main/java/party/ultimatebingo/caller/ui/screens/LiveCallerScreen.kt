package party.ultimatebingo.caller.ui.screens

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
    onSetAutoDrawSeconds: (Int) -> Unit,
    onSetShowQrLobby: (Boolean) -> Unit,
    onToggleAutoDrawPlayPause: () -> Unit,
    onToggleHostCardDaub: (Long, String) -> Unit,
    onSubmitHostBingo: () -> Unit,
    onKeepPlayingAfterBingo: () -> Unit,
    onEndRoundWithTrophy: () -> Unit,
    onStartNewRound: () -> Unit,
    onSwitchLibrary: () -> Unit,
    onDismissCastDisconnect: () -> Unit
) {
    val lib = ui.selectedLibrary ?: return
    val haptic = LocalHapticFeedback.current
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

    var seedInput by remember { mutableStateOf("") }
    var confirmReset by remember { mutableStateOf(false) }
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
                            "🎉 BINGO! — ${win.playerName.uppercase()}",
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

                    if (ui.playAlongEnabled) {
                        Button(
                            onClick = {
                                onToggleAutoDrawPlayPause()
                                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            },
                            enabled = remaining > 0 || ui.autoDrawRunning,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(58.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (ui.autoDrawRunning) Color(0xFFD97706) else BingoColors.Success,
                                contentColor = if (ui.autoDrawRunning) Color.White else Color(0xFF052E16)
                            )
                        ) {
                            Text(
                                when {
                                    remaining == 0 && lib.items.isNotEmpty() -> "All Labels Drawn"
                                    ui.autoDrawRunning -> "⏸ Pause · Next draw in ${ui.autoDrawRemainingSec}s"
                                    else -> "▶ Play"
                                },
                                fontSize = if (ui.autoDrawRunning) 17.sp else 20.sp,
                                fontWeight = FontWeight.Black
                            )
                        }
                    } else {
                        Button(
                            onClick = {
                                if (onDrawNext()) {
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                }
                            },
                            enabled = remaining > 0,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(58.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                        ) {
                            Text(
                                if (remaining == 0 && lib.items.isNotEmpty()) "All Labels Drawn" else "Draw Next",
                                fontSize = 20.sp,
                                fontWeight = FontWeight.Black
                            )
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

            // ==================== 2. HOST PLAY-ALONG DIGITAL CARD ====================
            if (ui.playAlongEnabled) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text("Your Play-Along Card", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                        if (ui.hostSeeds.isEmpty()) {
                            Text(
                                "Tap ▶ Play above to start the game and deal your digital bingo card(s).",
                                color = BingoColors.Muted,
                                fontSize = 13.sp
                            )
                        } else {
                            if (ui.hostSeeds.size > 1) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    ui.hostSeeds.forEachIndexed { idx, _ ->
                                        FilterChip(
                                            selected = selectedHostCardIdx == idx,
                                            onClick = { selectedHostCardIdx = idx },
                                            label = { Text("Card ${idx + 1}", fontSize = 12.sp) }
                                        )
                                    }
                                }
                            }
                            val safeIdx = selectedHostCardIdx.coerceIn(0, ui.hostSeeds.lastIndex)
                            val activeSeed = ui.hostSeeds[safeIdx]
                            val card = remember(lib.items, activeSeed, lib.hasFreeSpace) {
                                runCatching {
                                    BingoPrng.generateCardFromSeed(lib.items, activeSeed, freeSpace = lib.hasFreeSpace)
                                }.getOrNull()
                            }
                            val daubedSet = ui.hostDaubedKeysBySeed[activeSeed].orEmpty()

                            if (card != null) {
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        for (c in 0 until 5) {
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .clip(RoundedCornerShape(6.dp))
                                                    .background(colColors[c])
                                                    .padding(vertical = 5.dp),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Text(
                                                    colShort[c],
                                                    color = contrastTextFor(colColors[c]),
                                                    fontWeight = FontWeight.Black,
                                                    fontSize = 12.sp
                                                )
                                            }
                                        }
                                    }
                                    for (r in 0 until 5) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            for (c in 0 until 5) {
                                                val cell = card.cells[r * 5 + c]
                                                val isDaubed = cell.isFree || daubedSet.contains(cell.key)
                                                Box(
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .height(54.dp)
                                                        .clip(RoundedCornerShape(7.dp))
                                                        .background(
                                                            when {
                                                                cell.isFree -> Color(0xFF1E3A8A)
                                                                isDaubed -> Color(0xFF16A34A)
                                                                else -> BingoColors.Bg
                                                            }
                                                        )
                                                        .border(
                                                            1.dp,
                                                            when {
                                                                cell.isFree -> Color(0xFF60A5FA)
                                                                isDaubed -> Color(0xFF86EFAC)
                                                                else -> BingoColors.Border
                                                            },
                                                            RoundedCornerShape(7.dp)
                                                        )
                                                        .clickable(enabled = !cell.isFree) {
                                                            onToggleHostCardDaub(activeSeed, cell.key)
                                                        }
                                                        .padding(3.dp),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Text(
                                                        if (cell.isFree) "FREE" else cell.label,
                                                        fontSize = 10.sp,
                                                        fontWeight = if (isDaubed) FontWeight.Bold else FontWeight.Medium,
                                                        color = Color.White,
                                                        textAlign = TextAlign.Center,
                                                        maxLines = 2,
                                                        overflow = TextOverflow.Ellipsis,
                                                        lineHeight = 11.5.sp
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            val alreadyClaimedThisDraw = drawnItems.size <= ui.hostLastClaimedDraw
                            val canClaimBingo = drawnItems.size >= minDrawsForBingo &&
                                !alreadyClaimedThisDraw &&
                                ui.hostPlayerToken != null &&
                                ui.activeClaimBanner == null &&
                                ui.postBingoWinner == null

                            Button(
                                onClick = {
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                    onSubmitHostBingo()
                                },
                                enabled = canClaimBingo,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(54.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = Color(0xFFFBBF24),
                                    contentColor = Color(0xFF111827),
                                    disabledContainerColor = BingoColors.Elevated,
                                    disabledContentColor = BingoColors.Muted
                                )
                            ) {
                                Text(
                                    when {
                                        drawnItems.size < minDrawsForBingo -> "BINGO! (unlocks at draw #$minDrawsForBingo)"
                                        alreadyClaimedThisDraw -> "Claimed on draw #${drawnItems.size}"
                                        else -> "BINGO!"
                                    },
                                    fontSize = 19.sp,
                                    fontWeight = FontWeight.Black
                                )
                            }
                        }
                    }
                }
            }

            // ==================== 3. LOBBY PLAYERS ROSTER (HIDDEN IN PLAY-ALONG) ====================
            if (ui.activeSession != null && !ui.playAlongEnabled) {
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
                                keyboardActions = KeyboardActions(onDone = { onVerify(seedInput) }),
                                modifier = Modifier.weight(1f)
                            )
                            Button(
                                onClick = { onVerify(seedInput) },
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

            // ==================== 5. COLLAPSIBLE FLASHBOARD ====================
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

            // ==================== 6. COLLAPSIBLE DRAWN HISTORY ====================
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
        val playAlongEligible = ds.cardPriceCents == 0 && cast.connected

        ModalBottomSheet(
            onDismissRequest = { onShowCastSettings(false) },
            containerColor = BingoColors.Card
        ) {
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
                            "Locked at \$0.00 (Free) — Pro license required to sell digital cards.",
                            fontSize = 12.sp,
                            color = BingoColors.Muted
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
                                keyboardActions = KeyboardActions(onDone = {
                                    val parsed = priceText.toDoubleOrNull() ?: 0.0
                                    val cents = if (parsed <= 0.0) 0 else (parsed * 100).roundToInt().coerceIn(100, 50000)
                                    priceText = String.format(Locale.US, "%.2f", cents / 100.0)
                                    onUpdateGamePricing(cents, ds.maxCardsPerPlayer)
                                }),
                                modifier = Modifier.weight(1f)
                            )
                            Button(
                                onClick = {
                                    val parsed = priceText.toDoubleOrNull() ?: 0.0
                                    val cents = if (parsed <= 0.0) 0 else (parsed * 100).roundToInt().coerceIn(100, 50000)
                                    priceText = String.format(Locale.US, "%.2f", cents / 100.0)
                                    onUpdateGamePricing(cents, ds.maxCardsPerPlayer)
                                },
                                shape = RoundedCornerShape(9.dp)
                            ) { Text("Set") }
                        }
                        Text(
                            "\$0.00 fee up to \$4.99 · 10% at \$5.00+ (\$1.00 minimum for paid games)",
                            fontSize = 11.5.sp,
                            color = BingoColors.Muted
                        )
                    }
                }

                // ---- SECTION B: PLAY-ALONG MODE ----
                HorizontalDivider(color = BingoColors.Border)
                Text("PLAY-ALONG MODE", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("I want to play too", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(
                            if (playAlongEligible) "Turns Draw Next into Play/Pause auto-draw and deals you card(s)."
                            else "Available on free games while casting to a TV",
                            fontSize = 11.5.sp,
                            color = BingoColors.Muted
                        )
                    }
                    Switch(
                        checked = ui.playAlongEnabled,
                        onCheckedChange = onSetPlayAlongEnabled,
                        enabled = playAlongEligible || ui.playAlongEnabled
                    )
                }

                if (ui.playAlongEnabled) {
                    var autoSlider by remember(ui.autoDrawSeconds) { mutableStateOf(ui.autoDrawSeconds.toFloat()) }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            "Auto-Draw Timer: ${autoSlider.roundToInt()}s",
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.sp,
                            color = BingoColors.Muted
                        )
                        Slider(
                            value = autoSlider,
                            onValueChange = { autoSlider = it },
                            onValueChangeFinished = { onSetAutoDrawSeconds(autoSlider.roundToInt()) },
                            valueRange = 5f..120f
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(10, 15, 30, 60).forEach { preset ->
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

                // ---- SECTION C: TV DISPLAY SETTINGS ----
                HorizontalDivider(color = BingoColors.Border)
                Text("TV DISPLAY SETTINGS", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))
                Text("Changes sync live to your Chromecast TV and save to your account.", fontSize = 12.sp, color = BingoColors.Muted)

                Text("Stage Theme", fontWeight = FontWeight.Bold, fontSize = 13.sp, color = BingoColors.Muted)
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
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Flashboard Font Size: $pct%", fontWeight = FontWeight.Bold, fontSize = 13.sp, color = BingoColors.Muted)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(
                            onClick = {
                                val next = ((sliderScale - 0.10f).coerceIn(0.5f, 2.0f) * 20).roundToInt() / 20.0
                                sliderScale = next.toFloat()
                                onUpdateDisplaySettings { it.copy(boardFontScale = next) }
                            },
                            shape = RoundedCornerShape(8.dp)
                        ) { Text("−") }
                        OutlinedButton(
                            onClick = {
                                sliderScale = 1.0f
                                onUpdateDisplaySettings { it.copy(boardFontScale = 1.0) }
                            },
                            shape = RoundedCornerShape(8.dp)
                        ) { Text("100%") }
                        OutlinedButton(
                            onClick = {
                                val next = ((sliderScale + 0.10f).coerceIn(0.5f, 2.0f) * 20).roundToInt() / 20.0
                                sliderScale = next.toFloat()
                                onUpdateDisplaySettings { it.copy(boardFontScale = next) }
                            },
                            shape = RoundedCornerShape(8.dp)
                        ) { Text("+") }
                    }
                }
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
