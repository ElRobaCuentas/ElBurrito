import {
  ProfileAvatar,
  FacultyId,
  getAvatarCategory,
  getFaculty,
  getFacultyTagline,
  getProfileAvatar,
  isAvatarId,
} from '../../../shared/config/avatars';

export interface ProfilePresentation {
  avatar: ProfileAvatar | null;
  badge: string;
  subtitle: string | null;
}

export const getProfilePresentation = (
  avatar: ProfileAvatar | null,
  faculty: FacultyId | null,
): ProfilePresentation => {
  const safeAvatar = getProfileAvatar(avatar);
  const facultyOption = faculty ? getFaculty(faculty) : undefined;
  const portraitCategory = isAvatarId(safeAvatar) ? getAvatarCategory(safeAvatar) : undefined;
  const nickname =
    faculty && portraitCategory ? getFacultyTagline(faculty, portraitCategory) : null;
  const badge =
    nickname ?? facultyOption?.shortLabel ?? 'ESTUDIANTE';

  return {
    avatar: safeAvatar,
    badge,
    subtitle: facultyOption?.label ?? null,
  };
};
