<?php

namespace App\Policies;

use App\Models\Program;
use App\Models\User;

class BookingPolicy
{
    public function createPublic(?User $user, Program $program): bool
    {
        return $program->isPublished();
    }
}
