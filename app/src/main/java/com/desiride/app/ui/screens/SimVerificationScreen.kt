package com.desiride.app.ui.screens

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.SimCard
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.desiride.app.model.SimBindingStatus
import com.desiride.app.model.SimCardInfo
import com.desiride.app.ui.theme.*
import com.desiride.app.viewmodel.DesirideViewModel

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SimVerificationScreen(
    viewModel: DesirideViewModel,
    onVerificationSuccess: () -> Unit
) {
    val bindingStatus by viewModel.simBindingStatus.collectAsState()
    val availableSims by viewModel.availableSims.collectAsState()
    val selectedSim by viewModel.selectedSim.collectAsState()
    val phone by viewModel.phoneNumber.collectAsState()

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        if (isGranted) {
            viewModel.simManager.detectSimCards()
        }
    }

    LaunchedEffect(bindingStatus) {
        if (bindingStatus == SimBindingStatus.BOUND) {
            onVerificationSuccess()
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(36.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(DesiSaffron),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Default.Security,
                                contentDescription = null,
                                tint = DesiDark,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(12.dp))
                        Text(
                            text = "DesiShield™ Security",
                            fontWeight = FontWeight.Bold,
                            fontSize = 18.sp
                        )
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
                Text(
                    text = "Dual-SIM Device Binding",
                    fontSize = 24.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "Select your registered Indian telecom SIM to cryptographically link your ride account and prevent identity spoofing.",
                    fontSize = 14.sp,
                    color = Slate600
                )

                Spacer(modifier = Modifier.height(24.dp))

                // Request permission prompt if needed
                if (!viewModel.simManager.hasPhoneStatePermission()) {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = Slate100),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Default.PhoneAndroid,
                                contentDescription = null,
                                tint = DesiSaffronDark
                            )
                            Spacer(modifier = Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Auto-detect Active SIMs",
                                    fontWeight = FontWeight.SemiBold,
                                    fontSize = 14.sp
                                )
                                Text(
                                    text = "Grant phone state permission to read SIM slots.",
                                    fontSize = 12.sp,
                                    color = Slate600
                                )
                            }
                            Button(
                                onClick = {
                                    permissionLauncher.launch(Manifest.permission.READ_PHONE_STATE)
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = DesiDark),
                                shape = RoundedCornerShape(8.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                            ) {
                                Text("Detect", fontSize = 12.sp)
                            }
                        }
                    }
                    Spacer(modifier = Modifier.height(16.dp))
                }

                // SIM Slot Selection Cards
                Text(
                    text = "Active Device SIMs",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = Slate800
                )
                Spacer(modifier = Modifier.height(8.dp))

                availableSims.forEach { sim ->
                    val isSelected = selectedSim?.slotIndex == sim.slotIndex
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp)
                            .clickable { viewModel.selectSim(sim) },
                        shape = RoundedCornerShape(12.dp),
                        colors = CardDefaults.cardColors(
                            containerColor = if (isSelected) Slate100 else MaterialTheme.colorScheme.surface
                        ),
                        border = BorderStroke(
                            width = if (isSelected) 2.dp else 1.dp,
                            color = if (isSelected) DesiSaffron else Slate200
                        )
                    ) {
                        Row(
                            modifier = Modifier.padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(CircleShape)
                                    .background(if (isSelected) DesiSaffron else Slate200),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Default.SimCard,
                                    contentDescription = null,
                                    tint = if (isSelected) DesiDark else Slate600
                                )
                            }
                            Spacer(modifier = Modifier.width(14.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = sim.displayName,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 15.sp
                                )
                                Text(
                                    text = "Carrier: ${sim.carrierName} • Sub ID: ${sim.subscriptionId}",
                                    fontSize = 12.sp,
                                    color = Slate600
                                )
                            }
                            if (isSelected) {
                                Icon(
                                    imageVector = Icons.Default.CheckCircle,
                                    contentDescription = "Selected",
                                    tint = DesiEmerald
                                )
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(20.dp))

                // Phone Input Field
                OutlinedTextField(
                    value = phone,
                    onValueChange = { viewModel.setPhoneNumber(it) },
                    label = { Text("Registered Mobile Number") },
                    leadingIcon = {
                        Text(
                            text = "🇮🇳 +91",
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(start = 12.dp, end = 4.dp)
                        )
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    singleLine = true
                )

                Spacer(modifier = Modifier.height(16.dp))

                // Verification Status Messages
                AnimatedVisibility(visible = bindingStatus != SimBindingStatus.IDLE) {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(
                            containerColor = when (bindingStatus) {
                                SimBindingStatus.BOUND -> Color(0xFFECFDF5)
                                SimBindingStatus.ERROR -> Color(0xFFFEF2F2)
                                else -> Color(0xFFFFFBEB)
                            }
                        ),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            if (bindingStatus == SimBindingStatus.SENDING_SECURE_TOKEN ||
                                bindingStatus == SimBindingStatus.VERIFYING_CARRIER
                            ) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                    color = DesiSaffronDark
                                )
                                Spacer(modifier = Modifier.width(10.dp))
                            }
                            Text(
                                text = when (bindingStatus) {
                                    SimBindingStatus.SENDING_SECURE_TOKEN -> "Sending hardware handshake to carrier..."
                                    SimBindingStatus.VERIFYING_CARRIER -> "Verifying cryptographic SIM authorization..."
                                    SimBindingStatus.BOUND -> "✓ SIM verified & device cryptographically bound!"
                                    SimBindingStatus.ERROR -> "Verification failed. Check network or retry."
                                    else -> ""
                                },
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium,
                                color = when (bindingStatus) {
                                    SimBindingStatus.BOUND -> DesiEmerald
                                    SimBindingStatus.ERROR -> DesiRed
                                    else -> DesiSaffronDark
                                }
                            )
                        }
                    }
                }
            }

            // Bottom Binding Action Button
            Button(
                onClick = { viewModel.performSimBinding() },
                enabled = bindingStatus != SimBindingStatus.SENDING_SECURE_TOKEN &&
                        bindingStatus != SimBindingStatus.VERIFYING_CARRIER,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = DesiDark,
                    contentColor = Color.White
                )
            ) {
                Text(
                    text = if (bindingStatus == SimBindingStatus.BOUND) "Proceed to Desiride" else "Bind SIM & Verify Device",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
    }
}
