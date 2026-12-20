package com.desiride.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.desiride.app.model.SimBindingStatus
import com.desiride.app.ui.screens.HomeBookingScreen
import com.desiride.app.ui.screens.LiveRideScreen
import com.desiride.app.ui.screens.RideHistoryScreen
import com.desiride.app.ui.screens.SimVerificationScreen
import com.desiride.app.ui.theme.DesirideTheme
import com.desiride.app.viewmodel.DesirideViewModel

class MainActivity : ComponentActivity() {

    private val viewModel: DesirideViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            DesirideTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    DesirideApp(viewModel = viewModel)
                }
            }
        }
    }
}

@Composable
fun DesirideApp(viewModel: DesirideViewModel) {
    val navController = rememberNavController()
    val bindingStatus by viewModel.simBindingStatus.collectAsState()

    val startDestination = if (bindingStatus == SimBindingStatus.BOUND) {
        "home_booking"
    } else {
        "sim_verification"
    }

    NavHost(
        navController = navController,
        startDestination = startDestination
    ) {
        composable("sim_verification") {
            SimVerificationScreen(
                viewModel = viewModel,
                onVerificationSuccess = {
                    navController.navigate("home_booking") {
                        popUpTo("sim_verification") { inclusive = true }
                    }
                }
            )
        }

        composable("home_booking") {
            HomeBookingScreen(
                viewModel = viewModel,
                onRideBooked = {
                    navController.navigate("live_ride")
                },
                onNavigateHistory = {
                    navController.navigate("ride_history")
                },
                onNavigateSimBinding = {
                    navController.navigate("sim_verification")
                }
            )
        }

        composable("live_ride") {
            LiveRideScreen(
                viewModel = viewModel,
                onRideFinished = {
                    navController.navigate("home_booking") {
                        popUpTo("home_booking") { inclusive = true }
                    }
                }
            )
        }

        composable("ride_history") {
            RideHistoryScreen(
                viewModel = viewModel,
                onBack = {
                    navController.popBackStack()
                },
                onLogout = {
                    navController.navigate("sim_verification") {
                        popUpTo("home_booking") { inclusive = true }
                    }
                }
            )
        }
    }
}
