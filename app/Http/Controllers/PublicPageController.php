<?php

namespace App\Http\Controllers;

use App\Models\Program;
use App\Support\SharingPreview;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * The pages of the public app, which all have the same HTML except for their sharing preview.
 */
class PublicPageController extends Controller
{
    public function show(Request $request): Response
    {
        return $this->page($request->is('/') ? SharingPreview::home() : SharingPreview::general());
    }

    /**
     * A program that guests cannot open answers like one that does not exist.
     */
    public function program(string $identifier): Response
    {
        $program = $this->publishedProgram($identifier);

        return $this->page($program === null ? SharingPreview::general() : SharingPreview::ofProgram($program));
    }

    /**
     * By the rule of the public API. Without the database, the page opens all the same: the app then says what is wrong.
     */
    private function publishedProgram(string $identifier): ?Program
    {
        try {
            return (new Program)->resolveRouteBinding($identifier, 'slug');
        } catch (QueryException $exception) {
            report($exception);

            return null;
        }
    }

    private function page(SharingPreview $preview): Response
    {
        return response()->view('public', ['preview' => $preview])
            ->header(AppPageController::PAGE_HEADER, 'public');
    }
}
