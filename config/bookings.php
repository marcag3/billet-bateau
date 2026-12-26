<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Public bookings
    |--------------------------------------------------------------------------
    |
    | Seats of a public booking are held this many minutes while the guest confirms their email
    | address, and never past the departure. A guest, known by their email address, may have only so
    | many active bookings: confirmed or on hold, not cancelled, for an upcoming departure. Bookings
    | made by staff count toward that limit but are never refused because of it.
    |
    */

    'hold_minutes' => (int) env('BOOKING_HOLD_MINUTES', 30),

    'max_active_per_customer' => (int) env('BOOKING_MAX_ACTIVE_PER_CUSTOMER', 2),

    /*
    |--------------------------------------------------------------------------
    | Customer login links
    |--------------------------------------------------------------------------
    */

    'login_link_minutes' => (int) env('CUSTOMER_LOGIN_LINK_MINUTES', 30),

];
