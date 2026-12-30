<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** What staff retire, where a departure keeps it, and in which column. */
    private const array CREW = [
        'boats' => ['voyage_boat', 'boat_id'],
        'guides' => ['voyage_guide', 'guide_id'],
    ];

    /**
     * Erasing a boat or a guide took it off the departures that had left with it. Those erased before are gone for good.
     *
     * The deletion of a program reaches its boats before the departures that have them: it takes the assignments itself,
     * whatever the order of its foreign keys.
     */
    public function up(): void
    {
        Schema::table('boats', function (Blueprint $table): void {
            $table->timestamp('retired_at')->nullable();
        });
        Schema::table('guides', function (Blueprint $table): void {
            $table->timestamp('retired_at')->nullable();
        });

        foreach (self::CREW as $name => [$pivot, $column]) {
            Schema::table($pivot, function (Blueprint $table) use ($name, $column): void {
                $table->dropForeign([$column]);
                $table->foreign($column)->references('id')->on($name)->restrictOnDelete();
                $table->foreign('program_id')->references('id')->on('programs')->cascadeOnDelete();
            });
        }
    }

    public function down(): void
    {
        foreach (self::CREW as $name => [$pivot, $column]) {
            Schema::table($pivot, function (Blueprint $table) use ($name, $column): void {
                $table->dropForeign(['program_id']);
                $table->dropForeign([$column]);
                $table->foreign($column)->references('id')->on($name)->cascadeOnDelete();
            });
        }

        Schema::dropColumns('guides', 'retired_at');
        Schema::dropColumns('boats', 'retired_at');
    }
};
