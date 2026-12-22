package party.ultimatebingo.caller.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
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
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class)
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
    onPublishCode: (Boolean) -> Unit,
    onEndCode: (String) -> Unit,
    onShowQr: (Boolean) -> Unit,
    onShowCastSettings: (Boolean) -> Unit,
    onUpdateDisplaySettings: ((DisplaySettings) -> DisplaySettings) -> Unit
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

    var seedInput by remember { mutableStateOf("") }
    var confirmReset by remember { mutableStateOf(false) }
    var confirmNewCode by remember { mutableStateOf(false) }
    var confirmEndCode by remember { mutableStateOf(false) }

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
                            if (cast.connected) "Casting: ${cast.deviceName}" else if (cast.connecting) "Connecting to TVâ€¦" else "Not Casting",
                            fontSize = 11.5.sp,
                            color = if (cast.connected) BingoColors.Success else BingoColors.Muted
                        )
                    }
                },
                actions = {
                    NativeCastButton()
                    IconButton(onClick = { onShowCastSettings(true) }) {
                        Icon(Icons.Default.Settings, contentDescription = "TV Display Settings", tint = BingoColors.Text)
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
                        Text("Game Controls", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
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
                                "No label drawn yet.\nTap Draw Next to begin!",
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
                        ) { Text("â†© Undo") }

                        OutlinedButton(
                            onClick = { if (drawnItems.isNotEmpty()) confirmReset = true else onReset() },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(9.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                        ) { Text("â†» Reset") }
                    }
                }
            }

            // ==================== 2. CARD BINGO VERIFIER (ZERO CLUTTER) ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Card Bingo Verifier", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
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
                                        !vr.isRegistered -> "âš ï¸ Unregistered Card #${vr.seed}"
                                        isWin -> "ðŸŽ‰ BINGO! Card #${vr.seed}$src"
                                        else -> "âŒ No Bingo â€” Card #${vr.seed}$src"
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

                        // Compact 5x5 verification grid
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

            // ==================== 3. COLLAPSIBLE FLASHBOARD ====================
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

            // ==================== 4. COLLAPSIBLE DRAWN HISTORY ====================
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
                            Text("${drawnItems.size} item(s) Â· newest first", fontSize = 12.sp, color = BingoColors.Muted)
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

            // ==================== 5. PHONE DIGITAL CARDS (BOTTOM) ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("ðŸ“± Phone Digital Cards (Game Code)", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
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
                                    "${ui.sessionSeedCounts.mobile} phone card(s) Â· ${maxOf(ui.sessionSeedCounts.paper, lib.paperSeeds.size)} paper card(s) Â· ${if (sess.started || drawnItems.isNotEmpty()) "Locked (Started)" else "Open for Joins"}",
                                    fontSize = 12.sp,
                                    color = BingoColors.Muted
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(
                                        onClick = { confirmNewCode = true },
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(9.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCD34D))
                                    ) { Text("ðŸŽ² New Code") }

                                    OutlinedButton(
                                        onClick = { confirmEndCode = true },
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(9.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                                    ) { Text("âœ• End Code") }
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

    // Cast TV Live Settings Sheet (Theme & Flashboard Font Size)
    if (ui.showCastSettingsSheet) {
        val ds = ui.displaySettings
        ModalBottomSheet(
            onDismissRequest = { onShowCastSettings(false) },
            containerColor = BingoColors.Card
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Text("TV Audience Display Settings", fontWeight = FontWeight.ExtraBold, fontSize = 18.sp)
                Text("Changes sync live to your Chromecast TV and save to your account.", fontSize = 12.5.sp, color = BingoColors.Muted)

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
                        ) { Text("âˆ’") }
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
