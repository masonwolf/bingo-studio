package party.ultimatebingo.caller.ui.screens

import android.view.ContextThemeWrapper
import android.widget.Toast
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.mediarouter.app.MediaRouteButton
import party.ultimatebingo.caller.R
import party.ultimatebingo.caller.cast.CastUiState
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.BingoPrng
import party.ultimatebingo.caller.core.CatalogPackSummary
import party.ultimatebingo.caller.core.GameSession
import party.ultimatebingo.caller.ui.CallerUiState
import party.ultimatebingo.caller.ui.theme.BingoColors
import party.ultimatebingo.caller.ui.theme.contrastTextFor
import party.ultimatebingo.caller.ui.theme.parseHexColor
import com.google.android.gms.cast.framework.CastButtonFactory

@Composable
fun NativeCastButton(modifier: Modifier = Modifier) {
    AndroidView(
        modifier = modifier.size(44.dp),
        factory = { ctx ->
            val themedCtx = ContextThemeWrapper(ctx, R.style.Theme_BingoStudioCaller)
            MediaRouteButton(themedCtx).apply {
                runCatching { CastButtonFactory.setUpMediaRouteButton(ctx, this) }
            }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryPickerScreen(
    ui: CallerUiState,
    cast: CastUiState,
    onRefresh: () -> Unit,
    onOpenLibrary: (BingoLibrary) -> Unit,
    onSwitchSessionToLibrary: (BingoLibrary, GameSession) -> Unit,
    onResumeSession: (GameSession) -> Unit,
    onEndSession: (String) -> Unit,
    onOpenCatalog: () -> Unit,
    onCloseCatalog: () -> Unit,
    onImportPack: (CatalogPackSummary, String, Boolean) -> Unit,
    onSignOut: () -> Unit
) {
    var pendingEndCode by remember { mutableStateOf<String?>(null) }
    var pendingImportPack by remember { mutableStateOf<CatalogPackSummary?>(null) }
    var pendingSwitchTarget by remember { mutableStateOf<Pair<BingoLibrary, GameSession>?>(null) }

    Scaffold(
        containerColor = BingoColors.Bg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = BingoColors.Card),
                title = {
                    Column {
                        Text("My Bingo Libraries", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, color = BingoColors.Text)
                        Text(
                            if (cast.connected) "Casting to ${cast.deviceName}" else "@${ui.user?.username.orEmpty()}",
                            fontSize = 12.sp,
                            color = if (cast.connected) BingoColors.Success else BingoColors.Muted
                        )
                    }
                },
                actions = {
                    NativeCastButton()
                    IconButton(onClick = onRefresh) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = BingoColors.Text)
                    }
                    IconButton(onClick = onSignOut) {
                        Icon(Icons.AutoMirrored.Filled.ExitToApp, contentDescription = "Sign Out", tint = BingoColors.Muted)
                    }
                }
            )
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Active Live Session Resume/End Banners
            items(ui.activeSessions, key = { it.code }) { sess ->
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(
                            Brush.horizontalGradient(
                                listOf(BingoColors.Success.copy(alpha = 0.18f), BingoColors.Primary.copy(alpha = 0.18f))
                            )
                        )
                        .border(1.dp, BingoColors.Success.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
                        .padding(14.dp)
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                Modifier
                                    .size(10.dp)
                                    .clip(CircleShape)
                                    .background(BingoColors.Success)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                "Live Session ${sess.code} — ${sess.libraryName}",
                                fontWeight = FontWeight.ExtraBold,
                                color = Color(0xFFD1FAE5),
                                fontSize = 14.5.sp
                            )
                        }
                        Text(
                            "${sess.drawnCount} drawn · ${sess.seedCounts.mobile} phone card(s) · ${if (sess.started) "In Progress" else "Open for Joins"}",
                            color = BingoColors.Muted,
                            fontSize = 12.5.sp
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { onResumeSession(sess) },
                                shape = RoundedCornerShape(9.dp)
                            ) {
                                Icon(Icons.Default.PlayArrow, null, Modifier.size(18.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("Resume Game")
                            }
                            OutlinedButton(
                                onClick = { pendingEndCode = sess.code },
                                shape = RoundedCornerShape(9.dp),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                            ) {
                                Text("End Session")
                            }
                        }
                    }
                }
            }

            item {
                OutlinedButton(
                    onClick = onOpenCatalog,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.AutoMirrored.Filled.List, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Browse Shared Catalog Packs", fontWeight = FontWeight.Bold)
                }
            }

            if (ui.libraries.isEmpty() && !ui.busy) {
                item {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        Column(
                            modifier = Modifier.padding(24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Text("No Libraries Yet", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp)
                            Spacer(Modifier.height(6.dp))
                            Text(
                                "Tap \"Browse Shared Catalog Packs\" above to import a ready-to-play pack, or build custom libraries in the web Studio.",
                                color = BingoColors.Muted,
                                fontSize = 13.sp
                            )
                        }
                    }
                }
            }

            items(ui.libraries, key = { it.id }) { lib ->
                val shortCodes = BingoPrng.resolveColumnShortCodes(lib.columns.labels)
                val colors = BingoPrng.resolveColumnColors(lib.columns.colors)
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            val otherSession = ui.activeSessions.firstOrNull { it.libraryId != lib.id }
                            if (otherSession != null) {
                                pendingSwitchTarget = lib to otherSession
                            } else {
                                onOpenLibrary(lib)
                            }
                        },
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        // Show library name cleanly without distracting fingerprint
                        Text(lib.name, fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, color = BingoColors.Text)
                        val showPaperSeeds = ui.user?.isPro == true || lib.paperSeeds.isNotEmpty()
                        Text(
                            "${lib.items.size} items · ${if (lib.hasFreeSpace) "FREE space ON" else "25 labels (no FREE)"}${if (showPaperSeeds) " · ${lib.paperSeeds.size} paper seeds" else ""}",
                            fontSize = 12.5.sp,
                            color = BingoColors.Muted
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            for (i in 0 until 5) {
                                val bg = parseHexColor(colors[i])
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(bg)
                                        .padding(horizontal = 9.dp, vertical = 2.dp)
                                ) {
                                    Text(shortCodes[i], color = contrastTextFor(bg), fontSize = 11.sp, fontWeight = FontWeight.Black)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Switch Active Session Library Confirmation
    pendingSwitchTarget?.let { (lib, sess) ->
        AlertDialog(
            onDismissRequest = { pendingSwitchTarget = null },
            title = { Text("Switch Active Game (${sess.code})?") },
            text = {
                Text(
                    "Game ${sess.code} is live on \"${sess.libraryName}\". Switch it to \"${lib.name}\" (starts Round ${sess.roundNumber + 1} with fresh cards for players) or open without switching?"
                )
            },
            confirmButton = {
                Button(onClick = {
                    pendingSwitchTarget = null
                    onSwitchSessionToLibrary(lib, sess)
                }) {
                    Text("Switch Active Game (${sess.code})")
                }
            },
            dismissButton = {
                TextButton(onClick = {
                    pendingSwitchTarget = null
                    onOpenLibrary(lib)
                }) {
                    Text("Open Without Switching")
                }
            }
        )
    }

    // End Session Confirmation
    pendingEndCode?.let { code ->
        AlertDialog(
            onDismissRequest = { pendingEndCode = null },
            title = { Text("End Session $code?") },
            text = { Text("Phone cards issued for code $code will no longer pass verification.") },
            confirmButton = {
                TextButton(onClick = { onEndSession(code); pendingEndCode = null }) {
                    Text("End Session", color = BingoColors.Danger, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingEndCode = null }) { Text("Cancel") }
            }
        )
    }

    // Shared Catalog Modal Sheet
    if (ui.showCatalogSheet) {
        ModalBottomSheet(
            onDismissRequest = onCloseCatalog,
            containerColor = BingoColors.Card
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("Shared Catalog Packs", fontWeight = FontWeight.ExtraBold, fontSize = 19.sp)
                Text(
                    "Import any curated pack into your libraries. You choose whether your copy uses a FREE center space.",
                    color = BingoColors.Muted,
                    fontSize = 13.sp
                )
                val context = LocalContext.current
                LazyColumn(
                    modifier = Modifier.height(380.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(ui.catalogPacks, key = { it.id }) { pack ->
                        val isProPack = pack.accessTier == "pro"
                        val isLockedPro = isProPack && !pack.canImport
                        Card(
                            colors = CardDefaults.cardColors(containerColor = BingoColors.Bg),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Text(pack.name, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                                        if (!pack.isPublished) {
                                            Box(
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(999.dp))
                                                    .background(Color(0x33F59E0B))
                                                    .padding(horizontal = 7.dp, vertical = 2.dp)
                                            ) {
                                                Text("Unpublished", color = Color(0xFFFDE68A), fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                            }
                                        } else if (isProPack) {
                                            Box(
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(999.dp))
                                                    .background(if (isLockedPro) Color(0x33F59E0B) else Color(0x3310B981))
                                                    .padding(horizontal = 7.dp, vertical = 2.dp)
                                            ) {
                                                Text(
                                                    if (isLockedPro) "\uD83D\uDD12 Pro Pack" else "\uD83D\uDD13 Pro Pack",
                                                    color = if (isLockedPro) Color(0xFFFDE68A) else Color(0xFF6EE7B7),
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.Bold
                                                )
                                            }
                                        }
                                    }
                                    if (pack.description.isNotBlank()) {
                                        Text(pack.description, color = BingoColors.Muted, fontSize = 12.sp)
                                    }
                                    Text("${pack.itemCount} items", color = BingoColors.Primary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                                Spacer(Modifier.width(8.dp))
                                if (isLockedPro) {
                                    OutlinedButton(
                                        onClick = {
                                            Toast.makeText(
                                                context,
                                                "This pack requires a Pro account.",
                                                Toast.LENGTH_SHORT
                                            ).show()
                                        },
                                        shape = RoundedCornerShape(9.dp)
                                    ) {
                                        Text("\uD83D\uDD12 Pro", color = Color(0xFFFDE68A))
                                    }
                                } else {
                                    Button(onClick = { pendingImportPack = pack }, shape = RoundedCornerShape(9.dp)) {
                                        Text("Import")
                                    }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    // Import Pack Dialog (Creates one clean library; FREE space is toggled per game/PDF)
    pendingImportPack?.let { pack ->
        var customName by remember(pack.id) { mutableStateOf(pack.name) }
        AlertDialog(
            onDismissRequest = { pendingImportPack = null },
            title = { Text("Import \"${pack.name}\"") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = customName,
                        onValueChange = { customName = it },
                        label = { Text("Library Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text(
                        "You can toggle FREE Space on or off before each game or PDF print.",
                        fontSize = 12.sp,
                        color = BingoColors.Muted
                    )
                }
            },
            confirmButton = {
                Button(onClick = {
                    onImportPack(pack, customName, true)
                    pendingImportPack = null
                }) { Text("Import") }
            },
            dismissButton = {
                TextButton(onClick = { pendingImportPack = null }) { Text("Cancel") }
            }
        )
    }
}
