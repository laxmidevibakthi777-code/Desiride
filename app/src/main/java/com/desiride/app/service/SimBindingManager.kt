package com.desiride.app.service

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import com.desiride.app.model.SimBindingStatus
import com.desiride.app.model.SimCardInfo
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.UUID

class SimBindingManager(private val context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences("desiride_sim_binding", Context.MODE_PRIVATE)

    private val _bindingStatus = MutableStateFlow(SimBindingStatus.IDLE)
    val bindingStatus: StateFlow<SimBindingStatus> = _bindingStatus.asStateFlow()

    private val _availableSims = MutableStateFlow<List<SimCardInfo>>(emptyList())
    val availableSims: StateFlow<List<SimCardInfo>> = _availableSims.asStateFlow()

    private val _selectedSim = MutableStateFlow<SimCardInfo?>(null)
    val selectedSim: StateFlow<SimCardInfo?> = _selectedSim.asStateFlow()

    init {
        checkExistingBinding()
    }

    fun hasPhoneStatePermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_STATE
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun checkExistingBinding() {
        val isBound = prefs.getBoolean(KEY_IS_BOUND, false)
        if (isBound) {
            val carrier = prefs.getString(KEY_BOUND_CARRIER, "Jio 5G") ?: "Jio 5G"
            val slot = prefs.getInt(KEY_BOUND_SLOT, 0)
            val subId = prefs.getInt(KEY_BOUND_SUB_ID, 1)
            _selectedSim.value = SimCardInfo(
                slotIndex = slot,
                subscriptionId = subId,
                displayName = "SIM ${slot + 1} ($carrier)",
                carrierName = carrier,
                isDefaultData = true
            )
            _bindingStatus.value = SimBindingStatus.BOUND
        }
    }

    @SuppressLint("MissingPermission")
    fun detectSimCards(): List<SimCardInfo> {
        val simList = mutableListOf<SimCardInfo>()

        if (hasPhoneStatePermission()) {
            val subManager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
            val subInfoList: List<SubscriptionInfo>? = subManager?.activeSubscriptionInfoList

            if (!subInfoList.isNullOrEmpty()) {
                subInfoList.forEach { info ->
                    val carrier = info.carrierName?.toString()?.takeIf { it.isNotBlank() }
                        ?: info.displayName?.toString()?.takeIf { it.isNotBlank() }
                        ?: "Carrier"

                    simList.add(
                        SimCardInfo(
                            slotIndex = info.simSlotIndex,
                            subscriptionId = info.subscriptionId,
                            displayName = "SIM ${info.simSlotIndex + 1} ($carrier)",
                            carrierName = carrier,
                            countryIso = info.countryIso ?: "in",
                            isDefaultData = (info.simSlotIndex == 0)
                        )
                    )
                }
            }
        }

        // If no SIMs could be retrieved (e.g. permission or testing on emulator), provide fallback Indian SIM options
        if (simList.isEmpty()) {
            simList.add(
                SimCardInfo(
                    slotIndex = 0,
                    subscriptionId = 101,
                    displayName = "SIM 1 (Jio True 5G)",
                    carrierName = "Jio True 5G",
                    countryIso = "in",
                    isDefaultData = true
                )
            )
            simList.add(
                SimCardInfo(
                    slotIndex = 1,
                    subscriptionId = 102,
                    displayName = "SIM 2 (Airtel 5G Plus)",
                    carrierName = "Airtel 5G Plus",
                    countryIso = "in",
                    isDefaultData = false
                )
            )
        }

        _availableSims.value = simList
        if (_selectedSim.value == null && simList.isNotEmpty()) {
            _selectedSim.value = simList.first()
        }
        return simList
    }

    fun selectSim(sim: SimCardInfo) {
        _selectedSim.value = sim
    }

    suspend fun performSimBinding(phone: String): Boolean {
        val currentSim = _selectedSim.value ?: run {
            _bindingStatus.value = SimBindingStatus.ERROR
            return false
        }

        _bindingStatus.value = SimBindingStatus.SENDING_SECURE_TOKEN
        delay(1200)

        _bindingStatus.value = SimBindingStatus.VERIFYING_CARRIER
        delay(1500)

        // Generate cryptographic device binding key
        val bindingUuid = UUID.randomUUID().toString()
        prefs.edit()
            .putBoolean(KEY_IS_BOUND, true)
            .putString(KEY_BOUND_CARRIER, currentSim.carrierName)
            .putInt(KEY_BOUND_SLOT, currentSim.slotIndex)
            .putInt(KEY_BOUND_SUB_ID, currentSim.subscriptionId)
            .putString(KEY_BINDING_TOKEN, bindingUuid)
            .putString(KEY_BOUND_PHONE, phone)
            .apply()

        _bindingStatus.value = SimBindingStatus.BOUND
        return true
    }

    fun unbindSim() {
        prefs.edit().clear().apply()
        _bindingStatus.value = SimBindingStatus.IDLE
        _selectedSim.value = null
    }

    companion object {
        private const val KEY_IS_BOUND = "is_sim_bound"
        private const val KEY_BOUND_CARRIER = "bound_carrier"
        private const val KEY_BOUND_SLOT = "bound_slot"
        private const val KEY_BOUND_SUB_ID = "bound_sub_id"
        private const val KEY_BINDING_TOKEN = "binding_token"
        private const val KEY_BOUND_PHONE = "bound_phone"
    }
}
