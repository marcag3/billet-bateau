<?php

namespace App\Http\Controllers\Api;

use App\Data\Programs\PublicProgramData;
use App\Data\Programs\PublicProgramSummaryData;
use App\Http\Controllers\Controller;
use App\Models\Program;
use Illuminate\Http\JsonResponse;

class PublicProgramController extends Controller
{
    public function index(): JsonResponse
    {
        $programs = Program::query()
            ->active()
            ->orderBy('name')
            ->get()
            ->filter(static fn (Program $program): bool => $program->isPublished())
            ->values();

        return response()->json(['data' => PublicProgramSummaryData::collect($programs)]);
    }

    public function show(Program $program): JsonResponse
    {
        return response()->json(['data' => PublicProgramData::fromModel($program)]);
    }
}
