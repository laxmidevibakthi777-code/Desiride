package com.desiride.app.model

enum class VehicleCategory(
    val title: String,
    val subtitle: String,
    val baseFare: Int,
    val perKmRate: Int,
    val capacity: Int,
    val estimatedArrivalMins: Int
) {
    BIKE("Bike", "Fastest through traffic", 25, 8, 1, 3),
    AUTO("Auto", "Affordable local ride", 40, 12, 3, 4),
    MINI("Mini", "AC hatchback comfort", 70, 16, 4, 6),
    SEDAN("Sedan", "Spacious premium sedan", 110, 22, 4, 8);

    fun calculateFare(distanceKm: Double): Int {
        val calculated = baseFare + (distanceKm * perKmRate).toInt()
        return maxOf(calculated, baseFare)
    }
}

enum class RideStatus {
    SEARCHING,
    DRIVER_ASSIGNED,
    ARRIVING,
    IN_PROGRESS,
    COMPLETED,
    CANCELLED
}

data class Ride(
    val id: String = "",
    val pickupAddress: String = "",
    val dropoffAddress: String = "",
    val pickupLat: Double = 0.0,
    val pickupLng: Double = 0.0,
    val dropoffLat: Double = 0.0,
    val dropoffLng: Double = 0.0,
    val vehicleCategory: VehicleCategory = VehicleCategory.AUTO,
    val fareInr: Int = 0,
    val distanceKm: Double = 0.0,
    val durationMins: Int = 0,
    val otp: String = "4821",
    val status: RideStatus = RideStatus.SEARCHING,
    val driverName: String = "Rajesh Kumar",
    val driverPhone: String = "+91 98765 43210",
    val vehiclePlate: String = "DL 01 AB 7890",
    val driverRating: Double = 4.85,
    val createdAtTimestamp: Long = System.currentTimeMillis()
)

data class SimCardInfo(
    val slotIndex: Int,
    val subscriptionId: Int,
    val displayName: String,
    val carrierName: String,
    val countryIso: String = "in",
    val isDefaultData: Boolean = false
)

enum class SimBindingStatus {
    IDLE,
    SELECTING_SIM,
    SENDING_SECURE_TOKEN,
    VERIFYING_CARRIER,
    BOUND,
    ERROR
}

data class Driver(
    val id: String,
    val name: String,
    val phone: String,
    val vehicleType: VehicleCategory,
    val vehiclePlate: String,
    val rating: Double,
    val currentLat: Double,
    val currentLng: Double,
    val isOnline: Boolean
)
