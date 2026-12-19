# Dual-key PUF verifier

M-SCP 이중 보안 PUF 시연용 웹앱입니다. 서버 없이 정적 파일 두 개(`index.html`, `core.js`)로 동작합니다.

## GitHub Pages에 올리는 법

1. GitHub에서 새 저장소를 만듭니다 (예: `puf-verifier`). 비공개 저장소의 Pages는 유료 플랜에서만 되니, 무료 계정이면 Public으로 만드세요.
2. `index.html`, `core.js`, `README.md`를 저장소 루트에 올립니다 (Add file > Upload files).
3. Settings > Pages > Build and deployment에서 Source를 "Deploy from a branch", Branch를 `main` / `(root)`로 정하고 Save합니다.
4. 1~2분 뒤 `https://<아이디>.github.io/puf-verifier/` 주소가 생깁니다. 폰에서 이 주소를 열고 카메라 권한을 허용하면 실시간 뷰파인더가 켜집니다.

## 기능

- **1. Camera verification**: 등록(가시광 + UV)과 인증. "Live camera"로 실시간 촬영, 자동 인증 체크박스를 켜면 필름 윤곽이 멈추는 순간 자동으로 찍고 VERIFIED/REJECTED를 띄운 뒤 다시 스캔합니다.
- **2. Serial-gated renewal**: Serial Key가 맞을 때만 새 PL Key를 원장에 등록합니다.
- **3. Supply-chain run**: 가상 필름이 제조사, 패키징, 유통사, 고객을 거치는 시연 (정상, Case 1 바꿔치기, Case 2 무단 재가공).

## 필름 자동 인식

- 사진에서 필름의 네 모서리를 자동으로 찾고 원근 보정으로 정사각형으로 폅니다. 비스듬히 찍어도 됩니다.
- 모서리가 틀리면 주황색 원을 끌어서 고칠 수 있습니다.
- 필름이 90도 단위로 돌아가 있어도 자동으로 맞춥니다 (정사각형 필름은 방향 표시가 없으므로 네 방향을 모두 비교).
- 마지막으로 네 모서리를 키 기준으로 미세 조정해 남은 원근 오차를 줄입니다.

## 기록 저장

- GitHub Pages 버전은 기록(등록 소자, 원장)을 그 브라우저에만 저장합니다.
- PC에서 등록하고 폰에서 인증하려면 PC에서 "Copy records"를 누르고, 폰에서 "Import records"에 붙여넣으세요.

## 촬영 팁

- 폰 기본 카메라로는 156 µm 셀 구분이 빠듯합니다. 클립형 매크로 렌즈를 권장합니다.
- 필름이 화면의 절반 이상을 차지하도록, 배경은 필름과 대비되는 단색으로 찍으면 인식이 잘 됩니다.
- 판정 기준(Serial 0.25, PL 0.30)은 가상 데이터 기준값입니다. 실제 샘플로 같은 소자 반복 촬영과 다른 소자 촬영을 몇 번 해보고 "Decision thresholds"에서 조정하세요.
