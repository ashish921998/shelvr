package app.shelvr.save.onboarding

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import app.shelvr.kit.onboarding.WelcomeHandoff
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.pro.activityPro

@Composable
fun OnboardingGate(account: String, content: @Composable () -> Unit) {
    key(account) {
        val app = LocalContext.current.applicationContext as ShelvrApplication
        val store = app.onboarding
        var complete by remember { mutableStateOf<Boolean?>(null) }
        LaunchedEffect(Unit) {
            complete = store.io {
                WelcomeHandoff.consume(account, this)
                flag(WelcomeHandoff.completedKey(account))
            }
        }
        when (complete) {
            null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            false -> OnboardingFlow(account = account, onSignIn = null, onFinished = { complete = true })
            true -> {
                DisposableEffect(Unit) {
                    store.showingShell(account)
                    onDispose { store.showingShell(null) }
                }
                OnboardingReplay(app, account, activityPro())
                content()
            }
        }
    }
}
