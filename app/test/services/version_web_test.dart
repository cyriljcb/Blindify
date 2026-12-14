import 'package:app/services/version_web.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('codeDepuisLien : code du QR iPhone, normalisé', () {
    expect(codeDepuisLien(Uri.parse('http://pi.local:5000/play/?code=4652V')), '4652V');
    expect(codeDepuisLien(Uri.parse('http://pi.local:5000/play/?code=ab12c')), 'AB12C');
  });

  test('codeDepuisLien : absent ou mal formé', () {
    expect(codeDepuisLien(Uri.parse('http://pi.local:5000/play/')), isNull);
    expect(codeDepuisLien(Uri.parse('http://pi.local:5000/play/?code=')), isNull);
    expect(codeDepuisLien(Uri.parse('http://pi.local:5000/play/?code=%3Cb%3E')), isNull);
  });

  test('hors du web, pas d\'adresse de page', () => expect(adresseServeurDePage, isNull));
}
