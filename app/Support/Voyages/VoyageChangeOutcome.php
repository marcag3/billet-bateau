<?php

namespace App\Support\Voyages;

/**
 * What {@see VoyageLifecycle} did with the status that a device asked for. A refusal is an exception.
 */
enum VoyageChangeOutcome
{
    case Applied;
    case AlreadyDone;
}
