package com.aurevia.app.ui.webonly

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Laptop
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandGold
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.OnDarkMuted
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.SurfaceLight

@Composable
fun WebOnlyScreen(state: SessionState.WebOnly, onContinue: () -> Unit) {
    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        Surface(color = BrandDark, contentColor = Color.White) {
            Column(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 24.dp, vertical = 18.dp)) {
                Text("AUREVIA", color = BrandGold, style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 4.sp, fontWeight = FontWeight.Bold))
                Spacer(Modifier.height(4.dp))
                Text("Staff app", color = Color.White, style = MaterialTheme.typography.titleMedium)
            }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = SurfaceLight,
                shape = RoundedCornerShape(20.dp),
                border = BorderStroke(1.dp, OutlineLight),
            ) {
                Column(Modifier.padding(22.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        modifier = Modifier.size(72.dp).background(BrandWarm, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(Icons.Outlined.Laptop, contentDescription = null, tint = BrandDark, modifier = Modifier.size(34.dp))
                    }
                    Spacer(Modifier.height(16.dp))
                    Text(state.title, style = MaterialTheme.typography.headlineSmall, color = BrandText, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(10.dp))
                    Text(
                        state.message,
                        style = MaterialTheme.typography.bodyMedium,
                        color = BrandMuted,
                        textAlign = TextAlign.Center,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Your dashboards, reports, staff, menu and settings are all waiting for you in the web console — open it in any browser on a computer or tablet.",
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                        textAlign = TextAlign.Center,
                    )

                    Spacer(Modifier.height(20.dp))
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        color = BrandWarm,
                        shape = RoundedCornerShape(14.dp),
                    ) {
                        Column(Modifier.padding(14.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(
                                    modifier = Modifier.size(38.dp).background(BrandDark, CircleShape),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        state.fullName.split(" ").mapNotNull { it.firstOrNull()?.uppercaseChar() }.take(2).joinToString("").ifBlank { "A" },
                                        color = BrandGold,
                                        fontWeight = FontWeight.Bold,
                                        style = MaterialTheme.typography.labelLarge,
                                    )
                                }
                                Spacer(Modifier.size(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(state.fullName, style = MaterialTheme.typography.titleSmall, color = BrandText, maxLines = 1)
                                    if (state.email.isNotBlank()) {
                                        Text(state.email, style = MaterialTheme.typography.bodySmall, color = BrandMuted, maxLines = 1)
                                    }
                                }
                            }
                            if (state.roleNames.isNotEmpty()) {
                                Spacer(Modifier.height(10.dp))
                                Text(
                                    "Signed in as ${state.roleNames.joinToString(" · ")}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = BrandMuted,
                                )
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Icon(Icons.Outlined.Lock, contentDescription = null, tint = BrandMuted, modifier = Modifier.size(16.dp).padding(top = 1.dp))
                Spacer(Modifier.size(8.dp))
                Text(
                    "For security, this mobile session has been signed out. Sign in again below with a floor-staff account (waiter, kitchen, cashier or reception) to use the app on this device.",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
            }

            Spacer(Modifier.height(18.dp))
            PrimaryButton(text = "Sign in with another account", onClick = onContinue, modifier = Modifier.fillMaxWidth())

            Spacer(Modifier.height(16.dp))
            Text(
                "AUREVIA · Hospitality, beautifully connected.",
                style = MaterialTheme.typography.labelSmall,
                color = OnDarkMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}
