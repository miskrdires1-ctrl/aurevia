package com.aurevia.app.ui.login

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import coil.compose.AsyncImage
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.core.result.ErrorKind
import com.aurevia.app.data.remote.ApiProvider
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.ui.components.AppTextField
import com.aurevia.app.ui.components.Banner
import com.aurevia.app.ui.components.EmailKeyboardOptions
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.components.SecondaryButton
import com.aurevia.app.ui.components.Tone
import com.aurevia.app.ui.theme.Amber100
import com.aurevia.app.ui.theme.Amber600
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandGold
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.OnDarkMuted
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class LoginUiState(
    val email: String = "",
    val password: String = "",
    val passwordVisible: Boolean = false,
    val serverUrl: String = "",
    val savedServerUrl: String = "",
    val showServerSettings: Boolean = false,
    val submitting: Boolean = false,
    val testing: Boolean = false,
    val error: String? = null,
    val serverMessage: String? = null,
    val serverMessageOk: Boolean = false,
    val emailError: String? = null,
    val passwordError: String? = null,
    val serverError: String? = null,
)

@HiltViewModel
class LoginViewModel @Inject constructor(
    private val session: SessionManager,
    apiProvider: ApiProvider,
) : ViewModel() {
    private val savedUrl = apiProvider.currentServerUrl()
    private val _state = MutableStateFlow(LoginUiState(serverUrl = savedUrl, savedServerUrl = savedUrl))
    val state: StateFlow<LoginUiState> = _state.asStateFlow()

    fun onEmail(v: String) = _state.update { it.copy(email = v, emailError = null, error = null) }
    fun onPassword(v: String) = _state.update { it.copy(password = v, passwordError = null, error = null) }
    fun togglePassword() = _state.update { it.copy(passwordVisible = !it.passwordVisible) }
    fun onServerUrl(v: String) = _state.update { it.copy(serverUrl = v, serverError = null, serverMessage = null) }
    fun toggleServerSettings() = _state.update { it.copy(showServerSettings = !it.showServerSettings, serverMessage = null, serverError = null) }

    fun submit() {
        val s = _state.value
        if (s.submitting) return
        val email = s.email.trim()
        val emailError = when {
            email.isEmpty() -> "Enter your work email"
            !email.contains("@") || !email.substringAfter("@").contains(".") -> "Enter a valid email address"
            else -> null
        }
        val passwordError = if (s.password.isEmpty()) "Enter your password" else null
        if (emailError != null || passwordError != null) {
            _state.update { it.copy(emailError = emailError, passwordError = passwordError) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(submitting = true, error = null) }
            val result = session.login(email, s.password)
            result.onFailure { err ->
                val ex = err as? ApiException
                val message = when {
                    ex == null -> "Sign in failed. Please try again."
                    ex.kind == ErrorKind.NETWORK || ex.kind == ErrorKind.TIMEOUT ->
                        "Can't reach the server at ${_state.value.savedServerUrl}. Check the address under Server settings and that you're online."
                    ex.kind == ErrorKind.UNAUTHORIZED -> "Incorrect email or password."
                    ex.kind == ErrorKind.FORBIDDEN -> ex.message ?: "This account is not active."
                    else -> ex.message ?: "Sign in failed. Please try again."
                }
                _state.update { it.copy(submitting = false, error = message) }
            }
            result.onSuccess { _state.update { it.copy(submitting = false, password = "") } }
        }
    }

    fun saveServer() {
        val typed = _state.value.serverUrl
        session.updateServerUrl(typed).fold(
            onSuccess = { normalized ->
                _state.update {
                    it.copy(
                        serverUrl = normalized,
                        savedServerUrl = normalized,
                        serverMessage = "Server address saved.",
                        serverMessageOk = true,
                        serverError = null,
                        error = null,
                    )
                }
            },
            onFailure = { err ->
                _state.update { it.copy(serverError = err.message ?: "Enter a valid server address", serverMessage = null) }
            },
        )
    }

    fun testConnection() {
        if (_state.value.testing) return
        val typed = _state.value.serverUrl
        viewModelScope.launch {
            _state.update { it.copy(testing = true, serverMessage = null, serverError = null) }
            session.testConnection(typed).fold(
                onSuccess = { msg -> _state.update { it.copy(testing = false, serverMessage = msg, serverMessageOk = true) } },
                onFailure = { err ->
                    val ex = err as? ApiException
                    val msg = when (ex?.kind) {
                        ErrorKind.TIMEOUT, ErrorKind.NETWORK -> "Could not reach that address. Check the IP/host and that the API is running."
                        else -> ex?.message ?: "Connection test failed."
                    }
                    _state.update { it.copy(testing = false, serverMessage = msg, serverMessageOk = false) }
                },
            )
        }
    }
}

@Composable
fun LoginScreen(notice: String?, vm: LoginViewModel = hiltViewModel()) {
    val state by vm.state.collectAsState()
    val keyboard = LocalSoftwareKeyboardController.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(BrandWarm)
            .imePadding(),
    ) {
        // Brand hero
        Surface(color = BrandDark, contentColor = Color.White) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 44.dp, bottom = 30.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    modifier = Modifier.size(64.dp).background(Color.White.copy(alpha = 0.06f), RoundedCornerShape(18.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    AsyncImage(
                        model = "file:///android_asset/menu/logo.png",
                        contentDescription = "AUREVIA emblem",
                        modifier = Modifier.size(46.dp),
                    )
                }
                Spacer(Modifier.height(12.dp))
                Text("AUREVIA", color = BrandGold, style = MaterialTheme.typography.headlineSmall.copy(letterSpacing = 6.sp, fontWeight = FontWeight.Bold))
                Spacer(Modifier.height(4.dp))
                Text("Hospitality, beautifully connected.", color = OnDarkMuted, style = MaterialTheme.typography.bodyMedium)
            }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 22.dp),
        ) {
            if (notice != null) {
                Banner(text = notice, tone = Tone(Amber100, Amber600), modifier = Modifier.padding(bottom = 14.dp))
            }

            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = SurfaceLight,
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, OutlineLight),
            ) {
                Column(Modifier.padding(18.dp)) {
                    Text("Staff sign in", style = MaterialTheme.typography.titleLarge, color = BrandText)
                    Text(
                        "For waiters, kitchen, cashiers and reception. Owners and managers sign in on the web console.",
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                        modifier = Modifier.padding(top = 4.dp, bottom = 14.dp),
                    )

                    AppTextField(
                        value = state.email,
                        onValueChange = vm::onEmail,
                        label = "Work email",
                        placeholder = "waiter@yourhotel.com",
                        error = state.emailError,
                        enabled = !state.submitting,
                        leadingIcon = Icons.Outlined.Email,
                        keyboardOptions = EmailKeyboardOptions,
                        modifier = Modifier.padding(bottom = 6.dp),
                    )
                    AppTextField(
                        value = state.password,
                        onValueChange = vm::onPassword,
                        label = "Password",
                        error = state.passwordError,
                        enabled = !state.submitting,
                        leadingIcon = Icons.Outlined.Lock,
                        visualTransformation = if (state.passwordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                        keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                            keyboardType = KeyboardType.Password,
                            imeAction = ImeAction.Done,
                        ),
                        keyboardActions = KeyboardActions(onDone = {
                            keyboard?.hide()
                            vm.submit()
                        }),
                        trailingIcon = {
                            IconButton(onClick = vm::togglePassword) {
                                Icon(
                                    if (state.passwordVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                    contentDescription = if (state.passwordVisible) "Hide password" else "Show password",
                                    tint = BrandMuted,
                                )
                            }
                        },
                        modifier = Modifier.padding(bottom = 6.dp),
                    )

                    if (state.error != null) {
                        Banner(
                            text = state.error ?: "",
                            tone = Tone(com.aurevia.app.ui.theme.Danger100, com.aurevia.app.ui.theme.Danger600),
                            modifier = Modifier.padding(top = 8.dp, bottom = 4.dp),
                        )
                    }

                    PrimaryButton(
                        text = "Sign in",
                        onClick = {
                            keyboard?.hide()
                            vm.submit()
                        },
                        loading = state.submitting,
                        enabled = !state.submitting,
                        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                    )
                }
            }

            Spacer(Modifier.height(14.dp))

            // Server settings
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = SurfaceLight,
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, OutlineLight),
            ) {
                Column(Modifier.padding(14.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text("Server", style = MaterialTheme.typography.titleSmall, color = BrandText)
                            Text(
                                state.savedServerUrl,
                                style = MaterialTheme.typography.bodySmall,
                                color = BrandMuted,
                                maxLines = 1,
                            )
                        }
                        Text(
                            text = if (state.showServerSettings) "Hide" else "Change",
                            color = BrandDark,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier
                                .padding(start = 12.dp)
                                .background(BrandWarm, RoundedCornerShape(8.dp))
                                .clickable(onClick = vm::toggleServerSettings)
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                        )
                    }

                    if (state.showServerSettings) {
                        Spacer(Modifier.height(12.dp))
                        AppTextField(
                            value = state.serverUrl,
                            onValueChange = vm::onServerUrl,
                            label = "API server address",
                            placeholder = "http://10.0.2.2:4000",
                            error = state.serverError,
                            leadingIcon = Icons.Outlined.Settings,
                            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Uri),
                            modifier = Modifier.padding(bottom = 8.dp),
                        )
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            SecondaryButton(
                                text = "Test connection",
                                onClick = vm::testConnection,
                                loading = state.testing,
                                enabled = !state.testing && state.serverUrl.isNotBlank(),
                                modifier = Modifier.weight(1f),
                            )
                            PrimaryButton(
                                text = "Save",
                                onClick = vm::saveServer,
                                enabled = state.serverUrl.isNotBlank() && state.serverUrl.trim() != state.savedServerUrl,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Spacer(Modifier.height(4.dp))
                        if (state.testing) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                                CircularProgressIndicator(Modifier.size(14.dp), color = BrandMuted, strokeWidth = 2.dp)
                                Spacer(Modifier.width(8.dp))
                                Text("Contacting server…", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                            }
                        }
                        state.serverMessage?.let { msg ->
                            Banner(
                                text = msg,
                                tone = if (state.serverMessageOk) Tone(Success100, Success600) else Tone(com.aurevia.app.ui.theme.Danger100, com.aurevia.app.ui.theme.Danger600),
                                modifier = Modifier.padding(top = 8.dp),
                            )
                        }
                        Text(
                            "Android emulator uses http://10.0.2.2:4000 to reach this computer. On a phone, use the computer's Wi-Fi IP (for example http://192.168.1.20:4000).",
                            style = MaterialTheme.typography.bodySmall,
                            color = BrandMuted,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                }
            }

            Text(
                "AUREVIA staff app · v1.1.0",
                style = MaterialTheme.typography.labelSmall,
                color = BrandMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = 18.dp),
            )
        }
    }
}
