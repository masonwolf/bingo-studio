package party.ultimatebingo.caller.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import party.ultimatebingo.caller.ui.theme.BingoColors

@Composable
fun AuthScreen(
    busy: Boolean,
    errorMessage: String?,
    pending2faChallengeToken: String? = null,
    onSignIn: (String, String) -> Unit,
    onRegister: (String, String, String) -> Unit,
    onSubmit2fa: (String) -> Unit = {},
    onCancel2fa: () -> Unit = {}
) {
    var isRegister by remember { mutableStateOf(false) }
    var loginId by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var totpCode by remember { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }
    var showPassword by remember { mutableStateOf(false) }

    val shownError = localError ?: errorMessage
    val in2faStep = !pending2faChallengeToken.isNullOrBlank()

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(listOf(Color(0xFF162447), BingoColors.Bg))
            )
            .padding(20.dp),
        contentAlignment = Alignment.Center
    ) {
        Card(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState()),
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.cardColors(containerColor = BingoColors.Card)
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Brush.linearGradient(listOf(Color(0xFF2563EB), Color(0xFF7C3AED)))),
                    contentAlignment = Alignment.Center
                ) {
                    Text("B", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Black)
                }

                Spacer(Modifier.height(12.dp))
                Text(
                    if (in2faStep) "Two-Factor Verification" else "Ultimate Bingo",
                    fontSize = 22.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = BingoColors.Text
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    if (in2faStep)
                        "Enter the 6-digit code from your authenticator app or a one-time recovery code."
                    else
                        "Sign in to call live games, cast to Chromecast TVs, and verify player cards.",
                    fontSize = 13.sp,
                    color = BingoColors.Muted,
                    textAlign = TextAlign.Center
                )

                if (!in2faStep) {
                    Spacer(Modifier.height(16.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(BingoColors.Bg)
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Button(
                            onClick = { isRegister = false; localError = null },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(8.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (!isRegister) BingoColors.Primary else Color.Transparent,
                                contentColor = if (!isRegister) Color.White else BingoColors.Muted
                            )
                        ) { Text("Sign In", fontWeight = FontWeight.Bold) }

                        Button(
                            onClick = { isRegister = true; localError = null },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(8.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (isRegister) BingoColors.Primary else Color.Transparent,
                                contentColor = if (isRegister) Color.White else BingoColors.Muted
                            )
                        ) { Text("Create Account", fontWeight = FontWeight.Bold) }
                    }
                }

                if (!shownError.isNullOrBlank()) {
                    Spacer(Modifier.height(12.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(BingoColors.Danger.copy(alpha = 0.18f))
                            .padding(10.dp)
                    ) {
                        Text(shownError, color = Color(0xFFFCA5A5), fontSize = 13.sp)
                    }
                }

                Spacer(Modifier.height(14.dp))
                if (in2faStep) {
                    OutlinedTextField(
                        value = totpCode,
                        onValueChange = { totpCode = it; localError = null },
                        label = { Text("6-Digit Code or Recovery Code") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = {
                            if (totpCode.isBlank()) {
                                localError = "Enter your 6-digit authentication code or recovery code."
                            } else {
                                onSubmit2fa(totpCode.trim())
                            }
                        },
                        enabled = !busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                        else Text("Verify & Sign In", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = {
                            totpCode = ""
                            localError = null
                            onCancel2fa()
                        },
                        enabled = !busy,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = Color.Transparent,
                            contentColor = BingoColors.Muted
                        )
                    ) {
                        Text("\u2190 Back to Sign In", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    }
                } else if (!isRegister) {
                    OutlinedTextField(
                        value = loginId,
                        onValueChange = { loginId = it; localError = null },
                        label = { Text("Username or Email") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it; localError = null },
                        label = { Text("Password") },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = { PasswordEyeToggle(showPassword) { showPassword = !showPassword } },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = {
                            if (loginId.isBlank() || password.isBlank()) {
                                localError = "Enter your username/email and password."
                            } else {
                                onSignIn(loginId, password)
                            }
                        },
                        enabled = !busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                        else Text("Sign In", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                } else {
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it; localError = null },
                        label = { Text("Email Address") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = username,
                        onValueChange = { username = it; localError = null },
                        label = { Text("Username") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it; localError = null },
                        label = { Text("Password (min 8 chars)") },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = { PasswordEyeToggle(showPassword) { showPassword = !showPassword } },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = confirmPassword,
                        onValueChange = { confirmPassword = it; localError = null },
                        label = { Text("Confirm Password") },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = { PasswordEyeToggle(showPassword) { showPassword = !showPassword } },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = {
                            when {
                                email.isBlank() || username.length < 3 -> localError = "Enter a valid email and username (3+ chars)."
                                password.length < 8 -> localError = "Password must be at least 8 characters."
                                password != confirmPassword -> localError = "Passwords do not match."
                                else -> onRegister(email, username, password)
                            }
                        },
                        enabled = !busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                        else Text("Create Account", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

/** Eye icon (drawn; no extended-icons dependency). Open eye = password visible, slashed eye = masked. */
@Composable
private fun PasswordEyeToggle(visible: Boolean, onToggle: () -> Unit) {
    val tint = if (visible) Color(0xFF93C5FD) else Color(0xFF94A3B8)
    Box(
        modifier = Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(20.dp))
            .clickable(onClick = onToggle)
            .semantics { contentDescription = if (visible) "Hide password" else "Show password" },
        contentAlignment = Alignment.Center
    ) {
        Canvas(modifier = Modifier.size(24.dp)) {
            val w = size.width
            val h = size.height
            val sw = 2.2.dp.toPx()
            // Eye outline (almond) via oval
            drawOval(
                color = tint,
                topLeft = Offset(w * 0.04f, h * 0.27f),
                size = Size(w * 0.92f, h * 0.46f),
                style = Stroke(width = sw)
            )
            // Pupil
            drawCircle(color = tint, radius = w * 0.14f, center = Offset(w / 2f, h / 2f))
            if (!visible) {
                drawLine(
                    color = tint,
                    start = Offset(w * 0.12f, h * 0.88f),
                    end = Offset(w * 0.88f, h * 0.12f),
                    strokeWidth = sw,
                    cap = StrokeCap.Round
                )
            }
        }
    }
}