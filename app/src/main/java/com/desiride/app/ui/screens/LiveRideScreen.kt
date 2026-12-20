package com.desiride.app.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.desiride.app.model.RideStatus
import com.desiride.app.ui.theme.*
import com.desiride.app.viewmodel.DesirideViewModel

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LiveRideScreen(
    viewModel: DesirideViewModel,
    onRideFinished: () -> Unit
) {
    val currentRide by viewModel.currentRide.collectAsState()
    val sosTriggered by viewModel.sosTriggered.collectAsState()

    var showCancelDialog by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = when (currentRide?.status) {
                            RideStatus.SEARCHING -> "Searching Drivers..."
                            RideStatus.DRIVER_ASSIGNED -> "Driver Assigned"
                            RideStatus.ARRIVING -> "Driver Arriving"
                            RideStatus.IN_PROGRESS -> "Trip in Progress"
                            RideStatus.COMPLETED -> "Trip Completed"
                            else -> "Live Ride"
                        },
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp
                    )
                },
                actions = {
                    // SOS Emergency Button
                    Button(
                        onClick = { viewModel.triggerSos() },
                        colors = ButtonDefaults.buttonColors(containerColor = DesiRed),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Warning,
                            contentDescription = "SOS",
                            tint = Color.White,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("SOS", fontWeight = FontWeight.Black, fontSize = 12.sp)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface
                )
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(20.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                val ride = currentRide

                if (ride != null) {
                    // Progress Indicator Bar
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = DesiDark)
                    ) {
                        Column(modifier = Modifier.padding(18.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(
                                        modifier = Modifier
                                            .size(12.dp)
                                            .clip(CircleShape)
                                            .background(
                                                when (ride.status) {
                                                    RideStatus.SEARCHING -> DesiSaffron
                                                    RideStatus.COMPLETED -> DesiEmerald
                                                    else -> DesiEmerald
                                                }
                                            )
                                    )
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text(
                                        text = ride.vehicleCategory.title.uppercase(),
                                        fontWeight = FontWeight.Bold,
                                        color = DesiSaffron,
                                        fontSize = 13.sp
                                    )
                                }
                                Text(
                                    text = "₹${ride.fareInr}",
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 20.sp,
                                    color = Color.White
                                )
                            }

                            Spacer(modifier = Modifier.height(14.dp))

                            // Route Summary
                            Text(
                                text = "From: ${ride.pickupAddress}",
                                fontSize = 12.sp,
                                color = Slate200
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "To: ${ride.dropoffAddress}",
                                fontSize = 12.sp,
                                color = Slate200
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(18.dp))

                    // Status Specific Details Card
                    when (ride.status) {
                        RideStatus.SEARCHING -> {
                            Card(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(16.dp),
                                colors = CardDefaults.cardColors(containerColor = Slate100)
                            ) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(24.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally
                                ) {
                                    CircularProgressIndicator(
                                        color = DesiSaffronDark,
                                        strokeWidth = 3.dp,
                                        modifier = Modifier.size(48.dp)
                                    )
                                    Spacer(modifier = Modifier.height(16.dp))
                                    Text(
                                        text = "Broadcasting to nearby drivers...",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 16.sp
                                    )
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(
                                        text = "Connecting via low-latency DesiShield protocol",
                                        fontSize = 12.sp,
                                        color = Slate600
                                    )
                                }
                            }
                        }

                        RideStatus.DRIVER_ASSIGNED, RideStatus.ARRIVING, RideStatus.IN_PROGRESS -> {
                            // Driver info card + OTP
                            Card(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(16.dp),
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, Slate200)
                            ) {
                                Column(modifier = Modifier.padding(18.dp)) {
                                    // OTP Badge
                                    Card(
                                        shape = RoundedCornerShape(12.dp),
                                        colors = CardDefaults.cardColors(containerColor = Color(0xFFFEF3C7)),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(12.dp),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text(
                                                text = "START RIDE OTP",
                                                fontWeight = FontWeight.Bold,
                                                fontSize = 11.sp,
                                                color = Color(0xFF92400E)
                                            )
                                            Text(
                                                text = ride.otp,
                                                fontWeight = FontWeight.Black,
                                                fontSize = 22.sp,
                                                color = Color(0xFF78350F)
                                            )
                                        }
                                    }

                                    Spacer(modifier = Modifier.height(16.dp))

                                    // Driver Details Row
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .size(48.dp)
                                                .clip(CircleShape)
                                                .background(Slate200),
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Icon(
                                                imageVector = Icons.Default.Person,
                                                contentDescription = null,
                                                tint = Slate800,
                                                modifier = Modifier.size(28.dp)
                                            )
                                        }
                                        Spacer(modifier = Modifier.width(14.dp))
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = ride.driverName,
                                                fontWeight = FontWeight.Bold,
                                                fontSize = 16.sp
                                            )
                                            Text(
                                                text = "★ ${ride.driverRating} • ${ride.vehiclePlate}",
                                                fontSize = 13.sp,
                                                color = Slate600
                                            )
                                        }
                                        IconButton(
                                            onClick = { /* Call driver */ },
                                            modifier = Modifier
                                                .size(40.dp)
                                                .clip(CircleShape)
                                                .background(Color(0xFFDCFCE7))
                                        ) {
                                            Icon(
                                                imageVector = Icons.Default.Phone,
                                                contentDescription = "Call",
                                                tint = Color(0xFF166534),
                                                modifier = Modifier.size(20.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        RideStatus.COMPLETED -> {
                            Card(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(16.dp),
                                colors = CardDefaults.cardColors(containerColor = Color(0xFFECFDF5)),
                                border = BorderStroke(1.dp, Color(0xFFA7F3D0))
                            ) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(20.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.CheckCircle,
                                        contentDescription = null,
                                        tint = DesiEmerald,
                                        modifier = Modifier.size(48.dp)
                                    )
                                    Spacer(modifier = Modifier.height(12.dp))
                                    Text(
                                        text = "Ride Completed Successfully!",
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 18.sp,
                                        color = Color(0xFF065F46)
                                    )
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(
                                        text = "Total Paid: ₹${ride.fareInr} via UPI/Cash",
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 14.sp,
                                        color = Slate800
                                    )
                                }
                            }
                        }

                        else -> {}
                    }
                }
            }

            // Bottom Actions (Cancel or Finish)
            Column(modifier = Modifier.fillMaxWidth()) {
                if (currentRide?.status == RideStatus.COMPLETED) {
                    Button(
                        onClick = {
                            viewModel.resetCurrentRide()
                            onRideFinished()
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = DesiDark)
                    ) {
                        Text("Done & Book Another", fontWeight = FontWeight.Bold)
                    }
                } else {
                    OutlinedButton(
                        onClick = { showCancelDialog = true },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = DesiRed),
                        border = BorderStroke(1.dp, DesiRed)
                    ) {
                        Text("Cancel Ride", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        // Cancel Confirmation Dialog
        if (showCancelDialog) {
            AlertDialog(
                onDismissRequest = { showCancelDialog = false },
                title = { Text("Cancel Ride?") },
                text = { Text("Are you sure you want to cancel this booking?") },
                confirmButton = {
                    TextButton(
                        onClick = {
                            showCancelDialog = false
                            viewModel.cancelCurrentRide()
                            onRideFinished()
                        }
                    ) {
                        Text("Yes, Cancel", color = DesiRed)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showCancelDialog = false }) {
                        Text("Keep Ride")
                    }
                }
            )
        }

        // SOS Dialog
        if (sosTriggered) {
            AlertDialog(
                onDismissRequest = { viewModel.dismissSos() },
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Warning, contentDescription = null, tint = DesiRed)
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Emergency SOS Triggered", color = DesiRed)
                    }
                },
                text = {
                    Text("Your live GPS location and trip details have been dispatched to local emergency police (112) and your emergency contacts.")
                },
                confirmButton = {
                    Button(
                        onClick = { viewModel.dismissSos() },
                        colors = ButtonDefaults.buttonColors(containerColor = DesiDark)
                    ) {
                        Text("Dismiss Alert")
                    }
                }
            )
        }
    }
}
