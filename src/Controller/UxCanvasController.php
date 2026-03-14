<?php

namespace Drupal\ux_canvas\Controller;

use Drupal\Core\Controller\ControllerBase;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;

/**
 * UX Canvas Controller.
 */
class UxCanvasController extends ControllerBase {

  /**
   * Main editor page.
   */
  public function editor() {
    $user = $this->currentUser();
    $is_logged_in = $user->isAuthenticated();

    $designs = [];
    if ($is_logged_in) {
      $db = \Drupal::database();
      $results = $db->select('ux_canvas_designs', 'd')
        ->fields('d', ['id', 'title', 'updated', 'thumbnail'])
        ->condition('uid', $user->id())
        ->orderBy('updated', 'DESC')
        ->range(0, 20)
        ->execute()
        ->fetchAllAssoc('id');
      foreach ($results as $row) {
        $designs[] = [
          'id' => $row->id,
          'title' => $row->title,
          'updated' => date('M j, Y', $row->updated),
          'thumbnail' => $row->thumbnail,
        ];
      }
    }

    return [
      '#theme' => 'ux_canvas_editor',
      '#is_logged_in' => $is_logged_in,
      '#designs' => $designs,
      '#attached' => [
        'library' => ['ux_canvas/ux_canvas'],
        'drupalSettings' => [
          'uxCanvas' => [
            'isLoggedIn' => $is_logged_in,
            'saveUrl' => '/ux-canvas/save',
            'loadUrl' => '/ux-canvas/load',
            'deleteUrl' => '/ux-canvas/delete',
            'csrfToken' => \Drupal::csrfToken()->get('ux-canvas-save'),
          ],
        ],
      ],
    ];
  }

  /**
   * Save a design (authenticated users only).
   */
  public function save(Request $request) {
    $user = $this->currentUser();
    if (!$user->isAuthenticated()) {
      return new JsonResponse(['error' => 'Login required'], 403);
    }

    $data = json_decode($request->getContent(), TRUE);
    if (!$data) {
      return new JsonResponse(['error' => 'Invalid data'], 400);
    }

    $db = \Drupal::database();
    $now = \Drupal::time()->getRequestTime();

    $id = $data['id'] ?? NULL;
    $title = $data['title'] ?? 'Untitled Design';
    $canvas_data = json_encode($data['canvas'] ?? []);
    $thumbnail = $data['thumbnail'] ?? '';

    if ($id) {
      // Update existing.
      $existing = $db->select('ux_canvas_designs', 'd')
        ->fields('d', ['id'])
        ->condition('id', $id)
        ->condition('uid', $user->id())
        ->execute()
        ->fetchField();

      if (!$existing) {
        return new JsonResponse(['error' => 'Not found'], 404);
      }

      $db->update('ux_canvas_designs')
        ->fields([
          'title' => $title,
          'canvas_data' => $canvas_data,
          'thumbnail' => $thumbnail,
          'updated' => $now,
        ])
        ->condition('id', $id)
        ->condition('uid', $user->id())
        ->execute();
    }
    else {
      // Insert new.
      $id = $db->insert('ux_canvas_designs')
        ->fields([
          'uid' => $user->id(),
          'title' => $title,
          'canvas_data' => $canvas_data,
          'thumbnail' => $thumbnail,
          'created' => $now,
          'updated' => $now,
        ])
        ->execute();
    }

    return new JsonResponse(['success' => TRUE, 'id' => $id]);
  }

  /**
   * Load a design.
   */
  public function load($id) {
    $user = $this->currentUser();
    if (!$user->isAuthenticated()) {
      return new JsonResponse(['error' => 'Login required'], 403);
    }

    $db = \Drupal::database();
    $row = $db->select('ux_canvas_designs', 'd')
      ->fields('d')
      ->condition('id', $id)
      ->condition('uid', $user->id())
      ->execute()
      ->fetchObject();

    if (!$row) {
      return new JsonResponse(['error' => 'Not found'], 404);
    }

    return new JsonResponse([
      'id' => $row->id,
      'title' => $row->title,
      'canvas' => json_decode($row->canvas_data, TRUE),
      'thumbnail' => $row->thumbnail,
    ]);
  }

  /**
   * My designs page.
   */
  public function myDesigns() {
    $user = $this->currentUser();
    $db = \Drupal::database();
    $results = $db->select('ux_canvas_designs', 'd')
      ->fields('d', ['id', 'title', 'created', 'updated', 'thumbnail'])
      ->condition('uid', $user->id())
      ->orderBy('updated', 'DESC')
      ->execute()
      ->fetchAll();

    return [
      '#theme' => 'ux_canvas_my_designs',
      '#designs' => $results,
      '#attached' => ['library' => ['ux_canvas/ux_canvas']],
    ];
  }

  /**
   * Delete a design.
   */
  public function delete($id, Request $request) {
    $user = $this->currentUser();
    if (!$user->isAuthenticated()) {
      return new JsonResponse(['error' => 'Login required'], 403);
    }

    \Drupal::database()->delete('ux_canvas_designs')
      ->condition('id', $id)
      ->condition('uid', $user->id())
      ->execute();

    return new JsonResponse(['success' => TRUE]);
  }

}
