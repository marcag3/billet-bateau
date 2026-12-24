<?php

namespace App\Enums;

enum BookingCancelledBy: string
{
    case Customer = 'customer';
    case Staff = 'staff';
}
