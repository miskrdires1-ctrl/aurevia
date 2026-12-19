package com.aurevia.app.ui.navigation

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.ui.login.LoginScreen
import com.aurevia.app.ui.main.MainScreen
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandGold
import com.aurevia.app.ui.theme.OnDarkMuted
import com.aurevia.app.ui.webonly.WebOnlyScreen
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

@HiltViewModel
class RootViewModel @Inject constructor(val session: SessionManager) : ViewModel()

@Composable
fun AppNavHost() {
    val vm: RootViewModel = hiltViewModel()
    val state by vm.session.state.collectAsState()
    LaunchedEffect(Unit) { vm.session.bootstrap() }

    when (val current = state) {
        SessionState.Loading -> BootScreen()
        is SessionState.SignedOut -> LoginScreen(notice = current.notice)
        is SessionState.WebOnly -> WebOnlyScreen(
            state = current,
            onContinue = { vm.session.acknowledgeWebOnly() },
        )
        is SessionState.Active -> key(current.profile.userId) {
            MainScreen(sessionState = current)
        }
    }
}

@Composable
private fun BootScreen() {
    Box(Modifier.fillMaxSize().background(BrandDark), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text("AUREVIA", color = BrandGold, style = MaterialTheme.typography.headlineMedium.copy(letterSpacing = 6.sp, fontWeight = FontWeight.Bold))
            Spacer(Modifier.height(8.dp))
            Text("Hospitality, beautifully connected.", color = OnDarkMuted, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.height(28.dp))
            CircularProgressIndicator(color = BrandGold, strokeWidth = 2.dp, modifier = Modifier.size(28.dp))
        }
    }
}
