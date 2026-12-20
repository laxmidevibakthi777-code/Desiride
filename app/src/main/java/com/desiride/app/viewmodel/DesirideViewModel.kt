package com.desiride.app.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.desiride.app.model.Ride
import com.desiride.app.model.RideStatus
import com.desiride.app.model.SimBindingStatus
import com.desiride.app.model.SimCardInfo
import com.desiride.app.model.VehicleCategory
import com.desiride.app.service.LocationTrackingService
import com.desiride.app.service.SimBindingManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.UUID

class DesirideViewModel(application: Application) : AndroidViewModel(application) {

    val simManager = SimBindingManager(application)

    private val _phoneNumber = MutableStateFlow("+91 98765 43210")
    val phoneNumber: StateFlow<String> = _phoneNumber.asStateFlow()

    private val _isLoggedIn = MutableStateFlow(false)
    val isLoggedIn: StateFlow<Boolean> = _isLoggedIn.asStateFlow()

    val simBindingStatus: StateFlow<SimBindingStatus> = simManager.bindingStatus
    val availableSims: StateFlow<List<SimCardInfo>> = simManager.availableSims
    val selectedSim: StateFlow<SimCardInfo?> = simManager.selectedSim

    private val _selectedVehicle = MutableStateFlow(VehicleCategory.AUTO)
    val selectedVehicle: StateFlow<VehicleCategory> = _selectedVehicle.asStateFlow()

    private val _pickupAddress = MutableStateFlow("Hazratganj Market, Lucknow")
    val pickupAddress: StateFlow<String> = _pickupAddress.asStateFlow()

    private val _dropoffAddress = MutableStateFlow("Charbagh Railway Station, Lucknow")
    val dropoffAddress: StateFlow<String> = _dropoffAddress.asStateFlow()

    private val _estimatedDistanceKm = MutableStateFlow(5.6)
    val estimatedDistanceKm: StateFlow<Double> = _estimatedDistanceKm.asStateFlow()

    private val _currentRide = MutableStateFlow<Ride?>(null)
    val currentRide: StateFlow<Ride?> = _currentRide.asStateFlow()

    private val _rideHistory = MutableStateFlow<List<Ride>>(emptyList())
    val rideHistory: StateFlow<List<Ride>> = _rideHistory.asStateFlow()

    private val _isDriverMode = MutableStateFlow(false)
    val isDriverMode: StateFlow<Boolean> = _isDriverMode.asStateFlow()

    private val _driverOnline = MutableStateFlow(false)
    val driverOnline: StateFlow<Boolean> = _driverOnline.asStateFlow()

    private val _sosTriggered = MutableStateFlow(false)
    val sosTriggered: StateFlow<Boolean> = _sosTriggered.asStateFlow()

    private var rideSimulationJob: Job? = null

    init {
        simManager.detectSimCards()
        seedInitialHistory()
        if (simManager.bindingStatus.value == SimBindingStatus.BOUND) {
            _isLoggedIn.value = true
        }
    }

    private fun seedInitialHistory() {
        val pastRides = listOf(
            Ride(
                id = "RIDE-9812",
                pickupAddress = "Alambagh Bus Stand",
                dropoffAddress = "Chowk Bazaar, Lucknow",
                vehicleCategory = VehicleCategory.BIKE,
                fareInr = 65,
                distanceKm = 4.8,
                durationMins = 16,
                status = RideStatus.COMPLETED,
                driverName = "Amit Singh",
                vehiclePlate = "UP 32 AB 1234",
                createdAtTimestamp = System.currentTimeMillis() - 86400000L
            ),
            Ride(
                id = "RIDE-7741",
                pickupAddress = "Gomti Nagar Wave Mall",
                dropoffAddress = "CCS Airport Terminal 2",
                vehicleCategory = VehicleCategory.MINI,
                fareInr = 320,
                distanceKm = 18.2,
                durationMins = 38,
                status = RideStatus.COMPLETED,
                driverName = "Manoj Verma",
                vehiclePlate = "UP 32 CZ 9801",
                createdAtTimestamp = System.currentTimeMillis() - 172800000L
            )
        )
        _rideHistory.value = pastRides
    }

    fun setPhoneNumber(phone: String) {
        _phoneNumber.value = phone
    }

    fun selectSim(sim: SimCardInfo) {
        simManager.selectSim(sim)
    }

    fun performSimBinding() {
        viewModelScope.launch {
            val success = simManager.performSimBinding(_phoneNumber.value)
            if (success) {
                _isLoggedIn.value = true
            }
        }
    }

    fun setPickup(address: String) {
        _pickupAddress.value = address
    }

    fun setDropoff(address: String) {
        _dropoffAddress.value = address
    }

    fun selectVehicleCategory(category: VehicleCategory) {
        _selectedVehicle.value = category
    }

    fun bookRide() {
        val vehicle = _selectedVehicle.value
        val distance = _estimatedDistanceKm.value
        val fare = vehicle.calculateFare(distance)
        val otpCode = (1000..9999).random().toString()

        val ride = Ride(
            id = "DESI-" + (1000..9999).random(),
            pickupAddress = _pickupAddress.value,
            dropoffAddress = _dropoffAddress.value,
            pickupLat = 26.8467,
            pickupLng = 80.9462,
            dropoffLat = 26.8318,
            dropoffLng = 80.9234,
            vehicleCategory = vehicle,
            fareInr = fare,
            distanceKm = distance,
            durationMins = (distance * 3).toInt() + 4,
            otp = otpCode,
            status = RideStatus.SEARCHING,
            driverName = "Pawan Sharma",
            driverPhone = "+91 98234 56789",
            vehiclePlate = if (vehicle == VehicleCategory.BIKE) "UP 32 BK 5521" else "UP 32 AT 8890",
            driverRating = 4.88,
            createdAtTimestamp = System.currentTimeMillis()
        )

        _currentRide.value = ride
        startRideSimulation()
    }

    private fun startRideSimulation() {
        rideSimulationJob?.cancel()
        rideSimulationJob = viewModelScope.launch {
            // Step 1: Searching -> Driver Assigned
            delay(3500)
            _currentRide.value = _currentRide.value?.copy(status = RideStatus.DRIVER_ASSIGNED)

            // Step 2: Driver Arriving
            delay(4000)
            _currentRide.value = _currentRide.value?.copy(status = RideStatus.ARRIVING)

            // Step 3: Trip In Progress
            delay(5000)
            _currentRide.value = _currentRide.value?.copy(status = RideStatus.IN_PROGRESS)

            // Step 4: Completed
            delay(8000)
            _currentRide.value?.let { completedRide ->
                val finalRide = completedRide.copy(status = RideStatus.COMPLETED)
                _currentRide.value = finalRide
                _rideHistory.value = listOf(finalRide) + _rideHistory.value
            }
        }
    }

    fun cancelCurrentRide() {
        rideSimulationJob?.cancel()
        _currentRide.value?.let { ride ->
            val cancelledRide = ride.copy(status = RideStatus.CANCELLED)
            _rideHistory.value = listOf(cancelledRide) + _rideHistory.value
        }
        _currentRide.value = null
    }

    fun resetCurrentRide() {
        rideSimulationJob?.cancel()
        _currentRide.value = null
    }

    fun triggerSos() {
        _sosTriggered.value = true
    }

    fun dismissSos() {
        _sosTriggered.value = false
    }

    fun toggleDriverMode() {
        _isDriverMode.value = !_isDriverMode.value
    }

    fun setDriverOnline(online: Boolean) {
        _driverOnline.value = online
        if (online) {
            LocationTrackingService.startService(getApplication())
        } else {
            LocationTrackingService.stopService(getApplication())
        }
    }

    fun logout() {
        simManager.unbindSim()
        _isLoggedIn.value = false
        _currentRide.value = null
    }
}
